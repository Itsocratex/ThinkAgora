#!/usr/bin/env bash
set -euo pipefail

release=${GITHUB_SHA:?Falta el commit de GitHub}
: "${AWS_REGION:?Configura AWS_REGION}"
: "${GITHUB_OUTPUT:?GitHub Actions debe aportar GITHUB_OUTPUT}"

account=$(aws sts get-caller-identity --query Account --output text)
registry="$account.dkr.ecr.$AWS_REGION.amazonaws.com"
aws ecr get-login-password | docker login --username AWS --password-stdin "$registry"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT

for component in frontend backend n8n; do
  repository="thinkagora/$component"
  image="$registry/$repository"
  if [[ "$component" == n8n ]]; then
    context=infra/n8n
  else
    context="apps/$component"
  fi

  if ! aws ecr describe-images --repository-name "$repository" --image-ids "imageTag=$release" >/dev/null 2>&1; then
    docker build --platform linux/amd64 --build-arg "APP_VERSION=$release" --build-arg ENABLE_AWS_SMOKE=true --tag "$image:$release" "$context"
    docker push "$image:$release"
  fi

  digest=$(aws ecr describe-images --repository-name "$repository" --image-ids "imageTag=$release" --query 'imageDetails[0].imageDigest' --output text)
  [[ "$digest" =~ ^sha256:[[:xdigit:]]{64}$ ]]
  jq -cn --arg name "$component" --arg uri "$image@$digest" '{name: $name, imageUri: $uri}' >> "$scratch/digests.jsonl"
done

printf 'images=%s\n' "$(jq -cs 'map({(.name): .imageUri}) | add' "$scratch/digests.jsonl")" >> "$GITHUB_OUTPUT"
