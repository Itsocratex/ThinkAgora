#!/usr/bin/env bash
set -euo pipefail

environment=${1:?Indica qa o prod}
case $environment in
  qa|prod) ;;
  *) printf 'Entorno inválido: %s\n' "$environment" >&2; exit 1 ;;
esac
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

scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
aws ecs wait services-stable --cluster "$service" --services "$service"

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
