#!/usr/bin/env bash
set -euo pipefail

operation=${1:?Indica start, recreate, check-qa, ready, cleanup o cleanup-failed}
environment=${2:?Indica qa o prod}
case $environment in
  qa|prod) ;;
  *) exit 2 ;;
esac
: "${AWS_REGION:?Falta AWS_REGION}"
: "${AWS_STATE_BUCKET:?Falta AWS_STATE_BUCKET}"

directory=$(cd "$(dirname -- "${BASH_SOURCE[0]}")/../infra/aws" && pwd)
export TF_VAR_region=$AWS_REGION TF_VAR_stack=$environment TF_VAR_state_bucket=$AWS_STATE_BUCKET
prefix="thinkagora/ephemeral/$environment"
key="$prefix/lease.json"
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT

read_lease() {
  listing=$(aws s3api list-objects-v2 --no-paginate --bucket "$AWS_STATE_BUCKET" --prefix "$key" --output json) || return 2
  present=$(jq -r --arg key "$key" 'any(.Contents[]?; .Key == $key)' <<< "$listing") || return 2
  [[ $present == true ]] || return 1
  etag=$(aws s3api get-object --bucket "$AWS_STATE_BUCKET" --key "$key" "$scratch/lease.json" --query ETag --output text) || return 2
  if ! jq -e --arg env "$environment" '
    .environment == $env and (.owner | test("^[0-9]+-[0-9]+$")) and
    (.expires_at | type == "number") and (.images | type == "object")
  ' "$scratch/lease.json" >/dev/null; then
    printf 'La reserva de %s no tiene el formato esperado.\n' "$environment" >&2
    return 2
  fi
}

init() {
  terraform -chdir="$directory" init -reconfigure -input=false -lockfile=readonly \
    -backend-config="bucket=$AWS_STATE_BUCKET" -backend-config="region=$AWS_REGION" \
    -backend-config="key=$prefix/terraform.tfstate" -backend-config="workspace_key_prefix=$prefix/workspaces" \
    -backend-config=use_lockfile=true
  # Un estado anterior a la migración podría planificar el borrado incluso en start.
  state=$(terraform -chdir="$directory" state pull)
  if [[ -n $state ]] && ! jq -e 'all(.resources[]?; .mode != "managed" or .type != "aws_cloudwatch_log_group")' <<< "$state" >/dev/null; then
    echo 'Comprueba el estado y migra el grupo de CloudWatch a shared antes de continuar.' >&2
    exit 1
  fi
}

apply_plan() {
  terraform -chdir="$directory" plan "$@" -input=false -lock-timeout=120s -out="$scratch/environment.tfplan"
  terraform -chdir="$directory" apply -input=false -lock-timeout=120s "$scratch/environment.tfplan"
}

check_qa() {
  : "${QA_OWNER:?Falta la entrega validada en QA}"
  aws s3api get-object --bucket "$AWS_STATE_BUCKET" --key thinkagora/ephemeral/qa/lease.json "$scratch/qa.json" >/dev/null
  jq -e --arg owner "$QA_OWNER" --arg sha "$GITHUB_SHA" --argjson images "$RELEASE_IMAGES" --argjson now "$(date +%s)" '
    .environment == "qa" and .owner == $owner and .sha == $sha and .images == $images and .phase == "ready" and .expires_at > $now
  ' "$scratch/qa.json" >/dev/null || { echo "La reserva de QA ha cambiado o vencido." >&2; exit 1; }
}

case $operation in
  check-qa)
    check_qa
    ;;
  start|recreate)
    [[ $operation == start || $environment == prod ]] || exit 2
    : "${RELEASE_IMAGES:?Faltan los digests}"
    owner="${GITHUB_RUN_ID:?}-${GITHUB_RUN_ATTEMPT:?}"
    group="/ecs/thinkagora-$environment"
    if ! aws logs describe-log-groups --log-group-name-prefix "$group" --output json |
      jq -e --arg group "$group" 'any(.logGroups[]; .logGroupName == $group and .retentionInDays >= 14)' >/dev/null; then
      printf 'Comprueba el grupo %s y su retención mínima de 14 días en el stack shared.\n' "$group" >&2
      exit 1
    fi
    if [[ $environment == prod && $operation == start ]]; then
      check_qa
    fi
    jq -n --arg env "$environment" --arg owner "$owner" --arg sha "$GITHUB_SHA" \
      --argjson images "$RELEASE_IMAGES" --argjson expires "$(( $(date +%s) + 3600 ))" \
      '{environment:$env,owner:$owner,sha:$sha,images:$images,expires_at:$expires,phase:"starting"}' > "$scratch/new.json"
    if ! aws s3api put-object --bucket "$AWS_STATE_BUCKET" --key "$key" --body "$scratch/new.json" --if-none-match '*' >/dev/null; then
      printf 'No se pudo reservar %s. Si ya existe otra entrega, completa su revisión o ejecuta su limpieza.\n' "$environment" >&2
      exit 1
    fi
    printf 'Entrega de %s: %s\n' "$environment" "$owner" | tee -a "$GITHUB_STEP_SUMMARY"
    export TF_VAR_release_ref="$GITHUB_SHA/$owner"
    printf 'CloudWatch: %s, prefijo de streams: %s/\n' "$group" "$TF_VAR_release_ref"
    export TF_VAR_release_images=$RELEASE_IMAGES
    init
    apply_plan
    printf 'owner=%s\n' "$owner" >> "${GITHUB_OUTPUT:?}"
    ;;
  ready)
    owner="${GITHUB_RUN_ID:?}-${GITHUB_RUN_ATTEMPT:?}"
    minutes=${3:?Falta la ventana}
    [[ $minutes =~ ^[1-9][0-9]{0,3}$ ]]
    read_lease
    jq -e --arg owner "$owner" '.owner == $owner' "$scratch/lease.json" >/dev/null
    jq --argjson expires "$(( $(date +%s) + minutes * 60 ))" \
      '.phase="ready" | .expires_at=$expires' "$scratch/lease.json" > "$scratch/new.json"
    aws s3api put-object --bucket "$AWS_STATE_BUCKET" --key "$key" --body "$scratch/new.json" --if-match "$etag" >/dev/null
    printf '### %s · reserva `%s`\n\nSHA `%s` · ventana de %s minutos. Usa el ID completo para la limpieza manual.\n' \
      "$environment" "$owner" "$GITHUB_SHA" "$minutes" >> "$GITHUB_STEP_SUMMARY"
    ;;
  cleanup|cleanup-failed)
    requested_owner=${3:-}
    if [[ $operation == cleanup-failed ]]; then
      : "${requested_owner:?Falta la entrega fallida}"
    fi
    if read_lease; then
      :
    else
      # La ausencia de la reserva es el caso normal entre entregas. Los errores se propagan.
      status=$?
      [[ $status == 1 ]] && exit 0
      exit "$status"
    fi
    actual_owner=$(jq -r '.owner' "$scratch/lease.json")
    if [[ -n $requested_owner ]]; then
      if [[ $actual_owner != "$requested_owner" ]]; then
        # Un intento que nunca obtuvo la reserva no debe limpiar el entorno ocupado.
        [[ $operation == cleanup-failed ]] && exit 0
        printf 'El ID %s no corresponde a la reserva de %s. Usa el ID completo %s. No se eliminó nada.\n' \
          "$requested_owner" "$environment" "$actual_owner" >&2
        exit 1
      fi
    elif (( $(jq -r '.expires_at' "$scratch/lease.json") > $(date +%s) )); then
      exit 0
    fi
    if [[ $operation == cleanup-failed ]]; then
      service="thinkagora-$environment"
      printf 'Diagnóstico ECS de %s para %s (%s)\n' "$service" "$actual_owner" "$GITHUB_SHA"
      AWS_MAX_ATTEMPTS=1 aws ecs describe-services --cluster "$service" --services "$service" \
        --cli-connect-timeout 5 --cli-read-timeout 10 --output json \
        --query 'services[0].{running:runningCount,pending:pendingCount,events:events[:5].[createdAt,message]}' \
        || echo '::warning::No se pudieron consultar los eventos ECS. Continúa la limpieza.'
    fi
    export TF_VAR_release_images
    TF_VAR_release_images=$(jq -c '.images' "$scratch/lease.json")
    init
    if [[ -n $state ]] && jq -e 'any(.resources[]; .type == "aws_s3_bucket" and .name == "files")' <<< "$state" >/dev/null; then
      account=$(aws sts get-caller-identity --query Account --output text)
      bucket="thinkagora-$environment-files-$account-$AWS_REGION"
      # Solo se eliminan objetos de prueba. Terraform rechaza un bucket con otros datos.
      aws s3 rm "s3://$bucket/smoke/" --recursive --only-show-errors
    fi
    apply_plan -destroy
    aws s3api delete-object --bucket "$AWS_STATE_BUCKET" --key "$key" --if-match "$etag" >/dev/null
    ;;
  *) exit 2 ;;
esac
