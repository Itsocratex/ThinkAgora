#!/usr/bin/env bash
set -euo pipefail

: "${AWS_STATE_BUCKET:?}" "${GITHUB_REPOSITORY:?}" "${GITHUB_OUTPUT:?}"
file=$(mktemp)
trap 'rm -f -- "$file"' EXIT

approval() {
  gh api "repos/$GITHUB_REPOSITORY/actions/runs/$1/approvals" |
    jq -e 'map(select(any(.environments[]; .name == "prod"))) |
      length > 0 and all(.[]; .state == "approved" and .user.login == "JuliaanCZ")' >/dev/null ||
    { echo 'Falta la aprobación de Julián para PROD.' >&2; exit 1; }
}

case ${1:-} in
  approve)
    approval "${GITHUB_RUN_ID:?}"
    ;;
  save)
    owner="${GITHUB_RUN_ID:?}-${GITHUB_RUN_ATTEMPT:?}"
    approval "$GITHUB_RUN_ID"
    aws s3api get-object --bucket "$AWS_STATE_BUCKET" --key thinkagora/ephemeral/prod/lease.json "$file" >/dev/null
    record=$(jq -ce --arg owner "$owner" --arg sha "$GITHUB_SHA" --argjson images "$RELEASE_IMAGES" \
      --arg qa "${QA_OWNER:?}" --arg evidence "${EVIDENCE:?}" --arg report "${REPORT:?}" --argjson now "$(date +%s)" '
        select(.environment == "prod" and .phase == "ready" and .expires_at > $now and
          .owner == $owner and .sha == $sha and .images == $images) |
        {owner,sha,images,qa:$qa,evidence:$evidence,report:$report,verified_at:$now,approved_by:"JuliaanCZ"}
      ' "$file")
    printf '%s\n' "$record" > "$file"
    aws s3api put-object --bucket "$AWS_STATE_BUCKET" --key "thinkagora/verified/$owner.json" \
      --body "$file" --if-none-match '*' >/dev/null
    ;;
  load)
    owner=${VERIFIED_ID:?}
    [[ $owner =~ ^[0-9]+-[0-9]+$ ]] || { echo 'Se requiere el ID completo de la entrega verificada.' >&2; exit 1; }
    aws s3api get-object --bucket "$AWS_STATE_BUCKET" --key "thinkagora/verified/$owner.json" "$file" >/dev/null
    jq -e --arg owner "$owner" '
      .owner == $owner and .approved_by == "JuliaanCZ" and (.verified_at | type == "number") and
      (.sha | test("^[a-f0-9]{40}$")) and (.images | keys == ["backend","frontend","n8n"]) and
      (.qa | test("^[0-9]+-[0-9]+$")) and (.report | length > 0) and (.evidence | length > 0)
    ' "$file" >/dev/null
    approval "${owner%-*}"
    registry="$(aws sts get-caller-identity --query Account --output text).dkr.ecr.$AWS_REGION.amazonaws.com"
    for component in frontend backend n8n; do
      uri=$(jq -er --arg component "$component" '.images[$component]' "$file")
      digest=${uri##*@}
      [[ $digest =~ ^sha256:[a-f0-9]{64}$ && $uri == "$registry/thinkagora/$component@$digest" ]]
      aws ecr describe-images --repository-name "thinkagora/$component" --image-ids "imageDigest=$digest" \
        --output json | jq -e --arg digest "$digest" '.imageDetails[0].imageDigest == $digest' >/dev/null
    done
    jq -r '"sha=" + .sha, "images=" + (.images | tojson)' "$file" >> "$GITHUB_OUTPUT"
    ;;
  *) exit 2 ;;
esac
