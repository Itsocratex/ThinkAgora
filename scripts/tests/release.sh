#!/usr/bin/env bash
# Dobles locales. Ninguna prueba usa credenciales, Terraform ni recursos reales.
set -euo pipefail
cd "$(dirname "$0")/../.."
export AWS_STATE_BUCKET=fixture AWS_REGION=us-east-1 GITHUB_REPOSITORY=local/fixture
export GITHUB_RUN_ID=49725811375 GITHUB_RUN_ATTEMPT=1 QA_OWNER=49725811375-1
export GITHUB_SHA=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa VERIFIED_ID=$QA_OWNER
export REPORT=https://example.invalid/report EVIDENCE=https://example.invalid/evidence
export sandbox
sandbox=$(mktemp -d)
trap 'rm -rf -- "$sandbox"' EXIT
export GITHUB_OUTPUT="$sandbox/output" GITHUB_STEP_SUMMARY="$sandbox/summary"
export digest=sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
export RELEASE_IMAGES
RELEASE_IMAGES=$(jq -cn --arg digest "$digest" '["frontend","backend","n8n"] |
  map({key:.,value:("123456789012.dkr.ecr.us-east-1.amazonaws.com/thinkagora/"+.+"@"+$digest)}) | from_entries')

gh() {
  printf '[{"state":"%s","user":{"login":"JuliaanCZ"},"environments":[{"name":"prod"}]}]\n' "${DECISION:-approved}"
}
aws() {
  case "$1 $2" in
    "s3api list-objects-v2") echo '{"Contents":[{"Key":"thinkagora/ephemeral/prod/lease.json"}]}' ;;
    "s3api get-object")
      case "$6" in
        thinkagora/verified/*) cp "$sandbox/record" "$7" ;;
        thinkagora/ephemeral/qa/*) cp "$sandbox/qa" "$7" ;;
        thinkagora/ephemeral/prod/*) cp "$sandbox/prod" "$7"; echo etag ;;
        *) return 1 ;;
      esac ;;
    "s3api put-object")
      if [[ $6 == "thinkagora/verified/$VERIFIED_ID.json" && $9 == --if-none-match ]]; then
        cp "$8" "$sandbox/record"
      else
        echo "$6" >> "$sandbox/writes"
        return 1
      fi ;;
    "logs describe-log-groups") echo '{"logGroups":[{"logGroupName":"/ecs/thinkagora-prod","retentionInDays":14}]}' ;;
    "sts get-caller-identity") echo 123456789012 ;;
    "ecr describe-images") printf '{"imageDetails":[{"imageDigest":"%s"}]}' "${IMAGE:-$digest}" ;;
    *) echo "$1 $2" >> "$sandbox/writes"; return 1 ;;
  esac
}
terraform() { echo terraform >> "$sandbox/writes"; return 1; }
export -f aws gh terraform
reject() {
  if "$@" > "$sandbox/error" 2>&1; then echo "Debió fallar: $*" >&2; exit 1; fi
}
lease() {
  jq -n --arg environment "$1" --arg owner "$QA_OWNER" --arg sha "$GITHUB_SHA" \
    --argjson images "$RELEASE_IMAGES" --argjson end "$2" \
    '{environment:$environment,owner:$owner,sha:$sha,images:$images,phase:"ready",expires_at:$end}' > "$sandbox/$1"
}

lease prod 4102444800
lease qa 4102444800
bash scripts/aws-environment.sh check-qa qa
bash scripts/aws-environment.sh cleanup prod
reject bash scripts/aws-environment.sh cleanup prod 1
grep -q "$QA_OWNER" "$sandbox/error"
bash scripts/aws-environment.sh cleanup-failed prod 999-2
lease qa 1
reject bash scripts/aws-environment.sh start prod
[[ ! -e $sandbox/writes ]]
lease qa 4102444800
reject bash scripts/verified-release.sh load
DECISION=rejected reject bash scripts/verified-release.sh save
[[ ! -e $sandbox/record ]]
bash scripts/verified-release.sh save
original=$GITHUB_SHA
export GITHUB_SHA=cccccccccccccccccccccccccccccccccccccccc
reject bash scripts/aws-environment.sh start prod
DECISION=rejected reject bash scripts/verified-release.sh load
IMAGE=missing reject bash scripts/verified-release.sh load
bash scripts/verified-release.sh load
grep -q "^sha=$original" "$GITHUB_OUTPUT"
grep -q "$digest" "$GITHUB_OUTPUT"
[[ ! -e $sandbox/writes ]]
reject bash scripts/aws-environment.sh recreate prod
grep -q 'No se pudo reservar' "$sandbox/error" || { cat "$sandbox/error"; exit 1; }
[[ $(cat "$sandbox/writes") == thinkagora/ephemeral/prod/lease.json ]]
echo 'Reservas, limpieza, aprobación, digests y recreación verificados.'
