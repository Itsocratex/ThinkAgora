#!/usr/bin/env bash
set -euo pipefail

environment=${1:?Indica qa o prod}
case $environment in
  qa|prod) ;;
  *) printf 'Entorno inválido: %s\n' "$environment" >&2; exit 1 ;;
esac
: "${RELEASE_IMAGES:?Faltan los digests de la entrega}"
: "${GITHUB_SHA:?Falta el commit de la entrega}"
: "${AWS_REGION:?Falta la región de AWS}"

service="thinkagora-$environment"
url="https://${environment}-thinkagora.mateoyunga.dev/api/integration"
access_id=${CF_ACCESS_CLIENT_ID:-}
access_secret=${CF_ACCESS_CLIENT_SECRET:-}
headers=()
if [[ "$environment" == qa || -n "$access_id" || -n "$access_secret" ]]; then
  : "${access_id:?Configura CF_ACCESS_CLIENT_ID en el entorno de GitHub}"
  : "${access_secret:?Configura CF_ACCESS_CLIENT_SECRET en el entorno de GitHub}"
  # Lee los encabezados del entorno sin escribirlos en el log ni en la lista de procesos.
  headers=(-H @-)
fi

account=$(aws sts get-caller-identity --query Account --output text)
registry="$account.dkr.ecr.$AWS_REGION.amazonaws.com"
jq -e --arg registry "$registry" '
  type == "object" and (keys == ["backend", "frontend", "n8n"]) and
  all(to_entries[]; .key as $name | .value | type == "string" and
    startswith($registry + "/thinkagora/" + $name + "@sha256:") and
    (split("@sha256:") | length == 2 and (.[1] | test("^[0-9a-f]{64}$"))))
' <<< "$RELEASE_IMAGES" >/dev/null

previous=$(aws ecs describe-services --cluster "$service" --services "$service" --output json | jq -ec '.services[0] | select(.status == "ACTIVE")')
previous_task=$(jq -er '.taskDefinition' <<< "$previous")
previous_count=$(jq -er '.desiredCount' <<< "$previous")

scratch=$(mktemp -d)
deployment_started=false
finish() {
  local status=$?
  if (( status != 0 )) && [[ "$deployment_started" == true ]]; then
    printf 'La verificación de %s falló. Restablezco la tarea anterior.\n' "$environment" >&2
    if ! aws ecs update-service --cluster "$service" --service "$service" \
      --task-definition "$previous_task" --desired-count "$previous_count" >/dev/null; then
      printf 'No se pudo iniciar la recuperación de %s. Revisa ECS.\n' "$environment" >&2
    fi
  fi
  rm -rf "$scratch"
}
trap finish EXIT

# Toma la última definición de Terraform, incluso con el servicio en cero.
aws ecs describe-task-definition --task-definition "$service" --query taskDefinition --output json |
  jq --argjson images "$RELEASE_IMAGES" '
    if ([.containerDefinitions[].name] | sort) != ["backend", "cloudflared", "frontend", "n8n"]
    then error("La definición de ECS no contiene los cuatro contenedores esperados") else . end |
    del(.taskDefinitionArn, .revision, .status, .requiresAttributes, .compatibilities, .registeredAt, .registeredBy, .deregisteredAt) |
    .containerDefinitions |= map(.name as $name | if $images[$name] then .image = $images[$name] else . end)
  ' > "$scratch/task.json"

task=$(aws ecs register-task-definition --cli-input-json "file://$scratch/task.json" --query taskDefinition.taskDefinitionArn --output text)
[[ "$task" == arn:*:ecs:*:task-definition/"$service":* ]]
aws ecs update-service --cluster "$service" --service "$service" --task-definition "$task" --desired-count 1 >/dev/null
deployment_started=true
aws ecs wait services-stable --cluster "$service" --services "$service"
current=$(aws ecs describe-services --cluster "$service" --services "$service" --query 'services[0].taskDefinition' --output text)
[[ "$current" == "$task" ]] || { printf 'ECS no mantuvo la revisión desplegada.\n' >&2; exit 1; }

for attempt in {1..18}; do
  if printf 'CF-Access-Client-Id: %s\nCF-Access-Client-Secret: %s\n' "$access_id" "$access_secret" |
    curl --fail --silent --max-time 10 --proto '=https' "${headers[@]}" "$url" -o "$scratch/result.json" &&
    jq -e --arg commit "$GITHUB_SHA" '.status == "ok" and .release == $commit and .checks == ["s3","n8n","pgvector"]' "$scratch/result.json" >/dev/null 2>&1; then
    jq '{status, release, checks}' "$scratch/result.json"
    exit 0
  fi
  sleep 5
done

printf 'No se pudo verificar %s a través de %s.\n' "$GITHUB_SHA" "$url" >&2
exit 1
