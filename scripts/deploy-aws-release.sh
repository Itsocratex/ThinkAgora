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
attempts=18
stable=true
if ! aws ecs wait services-stable --cluster "$service" --services "$service"; then
  # La sonda de ECS también depende de /api/integration. Recoge un diagnóstico
  # aunque la tarea nunca llegue a estabilizarse, sin aprobar el despliegue.
  echo 'ECS no alcanzó un estado estable.' >&2
  stable=false
  attempts=1
fi

check_frontend() {
  printf 'CF-Access-Client-Id: %s\nCF-Access-Client-Secret: %s\n' "$access_id" "$access_secret" |
    curl --fail --silent --max-time 10 --proto '=https' "${headers[@]}" "${url%/api/integration}/version.json" |
    jq -e --arg sha "$GITHUB_SHA" '.version == $sha' >/dev/null
}

for ((attempt=1; attempt<=attempts; attempt++)); do
  stage=desconocida
  if code=$(printf 'CF-Access-Client-Id: %s\nCF-Access-Client-Secret: %s\n' "$access_id" "$access_secret" |
    curl --silent --max-time 10 --proto '=https' "${headers[@]}" "$url" -o "$scratch/result.json" -w '%{http_code}'); then
    if [[ $stable == true && $code == 200 ]] && check_frontend &&
      jq -es --arg commit "$GITHUB_SHA" '
        select(length == 1) | .[0] |
        select(.status == "ok" and .release == $commit and .checks == ["s3","n8n","pgvector"]) |
        {status, release, checks}' "$scratch/result.json" 2>/dev/null; then
      exit 0
    fi
    # Nunca volcar cuerpos, cabeceras ni texto arbitrario en Actions.
    stage=$(jq -ers '.[0].stage | select(. == "s3" or . == "s3_cleanup" or . == "n8n" or . == "pgvector")' \
      "$scratch/result.json" 2>/dev/null) || stage=desconocida
  else
    code=000
  fi
  printf 'Intento %d/%d: HTTP %s, etapa=%s\n' "$attempt" "$attempts" "$code" "$stage" >&2
  if (( attempt < attempts )); then
    sleep 5
  fi
done

printf 'No se pudo verificar %s a través de %s.\n' "$GITHUB_SHA" "$url" >&2
exit 1
