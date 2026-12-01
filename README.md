# ThinkAgora

GitHub Actions construye las imágenes del piloto, las publica en Amazon ECR y despliega QA. El entorno protegido `prod` espera la aprobación antes de promover los mismos digests. Cloudflare Tunnel publica los dos frontends y Cada entrega aprovisiona su VPC, ECS Fargate, S3 y RDS PostgreSQL, y GitHub Actions los elimina tras la revisión.

| Entorno | URL | Acceso |
| --- | --- | --- |
| QA | [qa-thinkagora.mateoyunga.dev](https://qa-thinkagora.mateoyunga.dev) | Cloudflare Access para el equipo y token de servicio para Actions |
| PROD | [prod-thinkagora.mateoyunga.dev](https://prod-thinkagora.mateoyunga.dev) | HTTPS, con Access opcional |

## Prueba local

Con Docker en ejecución, desde la raíz:

```powershell
docker compose -f compose.smoke.yml up --build -d --wait
Invoke-RestMethod http://localhost:8080/api/n8n-ping
docker compose -f compose.smoke.yml down
```

Esta prueba local recorre frontend, backend y n8n. En AWS, `/api/integration` también comprueba la escritura y lectura de un objeto temporal en S3 y una consulta vectorial real en PostgreSQL con `pgvector`.

## 1. Preparar GitHub

El flujo usa un repositorio público para las reglas de aprobación de GitHub Environments. Ve a **Settings → Environments** y crea `qa` y `prod`. En ambos, usa **Selected branches and tags** y añade una regla de tipo **Branch** para `main`. En `prod`, añade al responsable como **Required reviewer**. Activa **Prevent self-review** si el autor de la entrega debe esperar a otra persona. El workflow comprueba que ambos entornos permitan únicamente `main` y que `prod` tenga un revisor obligatorio.

En **Settings → Rules → Rulesets**, crea un ruleset activo para `main`. Exige un pull request y que pase el check **Validate PR** de GitHub Actions antes de fusionarlo. **ThinkAgora · Pull Request CI** compila y prueba los contenedores en el runner y valida Terraform.

### Al transferir el repositorio

Actualiza `origin` a la nueva URL y comprueba que GitHub Actions esté habilitado. Verifica que `qa` y `prod` sigan limitados a `main` y designa en `prod` un revisor con acceso en la cuenta de destino. Revisa desde la cuenta de destino los secretos y las variables de Actions asociados al repositorio. [Transferencia de repositorios](https://docs.github.com/en/repositories/creating-and-managing-repositories/transferring-a-repository)

Si AWS ya está configurado, actualiza `github_oidc_subject` con el nombre e ID del nuevo propietario y los datos vigentes del repositorio. Aplica el cambio de Terraform antes del primer despliegue desde la nueva cuenta para actualizar la confianza del rol de publicación y de los roles de QA y PROD. [Formato de OIDC](https://docs.github.com/en/actions/reference/security/oidc#immutable-subject-claims)

## 2. Configurar Cloudflare

1. Crea dos túneles administrados, uno para cada entorno. En cada túnel configura el hostname de la tabla con el destino `http://127.0.0.1:8080`. `cloudflared` correrá junto al frontend dentro de la misma tarea ECS.
2. En AWS Systems Manager → Parameter Store, crea `/thinkagora/cloudflare/qa` y `/thinkagora/cloudflare/prod` en `us-east-1`. Para cada parámetro elige **Standard**, **SecureString** y la clave administrada `alias/aws/ssm`. En **Value**, pega únicamente el token del túnel correspondiente, disponible en **Networking → Tunnels → Overview → Add a replica**. ECS los usa para inyectar `TUNNEL_TOKEN` en `cloudflared` al iniciar la tarea. Si cambias un token, inicia una nueva tarea para que lo cargue. [Crear parámetros en AWS](https://docs.aws.amazon.com/systems-manager/latest/userguide/parameter-create-console.html)
3. Configura una aplicación de Cloudflare Access para QA con acceso para el equipo y una política **Service Auth** para GitHub Actions. Guarda `CF_ACCESS_CLIENT_ID` y `CF_ACCESS_CLIENT_SECRET` como secretos del entorno `qa` de GitHub. Si proteges PROD con Access, configura un token y sus secretos también en `prod`.
4. Verifica que los dos hostnames tengan cobertura HTTPS. Ambos son subdominios de primer nivel y quedan cubiertos por el certificado Universal SSL `*.mateoyunga.dev` cuando los registros están en modo Proxied. [Cobertura de Universal SSL](https://developers.cloudflare.com/ssl/edge-certificates/universal-ssl/limitations/)

## 3. Preparar AWS

Ejecuta estos comandos desde un clon actualizado en CloudShell, con el usuario IAM administrador. Usa el bucket privado y versionado del piloto. El estado nuevo usa claves distintas del estado anterior.

```bash
if ! command -v terraform >/dev/null; then
  version=1.17.2
  archive="terraform_${version}_linux_amd64.zip"
  release="https://releases.hashicorp.com/terraform/$version"
  mkdir -p "$HOME/.local/bin"
  (
    set -euo pipefail
    cd "$(mktemp -d /tmp/thinkagora-cli.XXXXXX)"
    curl -fsSLO "$release/$archive"
    curl -fsSLO "$release/terraform_${version}_SHA256SUMS"
    awk -v archive="$archive" '$2 == archive' "terraform_${version}_SHA256SUMS" | sha256sum -c -
    unzip -jo "$archive" terraform -d "$HOME/.local/bin"
  )
  export PATH="$HOME/.local/bin:$PATH"
fi

export AWS_REGION=us-east-1 AWS_PAGER=''
account=$(aws sts get-caller-identity --query Account --output text)
bucket="thinkagora-tfstate-$account-$AWS_REGION"
export TF_VAR_region="$AWS_REGION" TF_VAR_stack=shared TF_VAR_state_bucket="$bucket"
repo=$(curl -fsSL https://api.github.com/repos/Matein0411/ThinkAgora)
export TF_VAR_github_oidc_subject=$(jq -er '"repo:\(.owner.login)@\(.owner.id)/\(.name)@\(.id):ref:refs/heads/main"' <<< "$repo")
export TF_DATA_DIR=$(mktemp -d /tmp/thinkagora-terraform.XXXXXX)

terraform -chdir=infra/aws init -reconfigure -input=false -lockfile=readonly \
  -backend-config="bucket=$bucket" -backend-config="region=$AWS_REGION" \
  -backend-config=key=thinkagora/ephemeral/shared/terraform.tfstate -backend-config=use_lockfile=true
terraform -chdir=infra/aws plan -out=shared.tfplan
```

El plan compartido debe crear ECR, OIDC y los roles. Después de revisarlo:

```bash
terraform -chdir=infra/aws apply shared.tfplan
terraform -chdir=infra/aws output -json release_settings
```

Si la cuenta ya tiene un proveedor OIDC para GitHub administrado fuera de este stack, exporta su ARN en `TF_VAR_github_oidc_provider_arn` antes del plan. Usa la URL actual del repo si ya cambió de propietario. Si el repo conserva el formato OIDC anterior, ajusta el sujeto a `repo:OWNER/REPO:ref:refs/heads/main`. [OIDC de GitHub](https://docs.github.com/en/actions/reference/security/oidc#immutable-subject-claims)

El plan compartido crea ECR, OIDC y los roles. QA y PROD se aprovisionan bajo demanda. Sus estados y sus reservas se guardan en prefijos distintos de S3. Cada base RDS genera su propia credencial administrada. [Credenciales de RDS](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/rds-secrets-manager.html)

## 4. Ejecutar y limpiar el piloto

1. En **Settings → Secrets and variables → Actions → Variables**, registra las siete **Repository variables** de `release_settings`. `PROD_REVIEW_MINUTES` es opcional y vale 60 por defecto. Los secretos de Cloudflare siguen en el entorno `qa`.
2. Al fusionar un PR a `main`, **ThinkAgora · AWS Deployment** publica las imágenes, aprovisiona QA y comprueba `s3`, `n8n` y `pgvector`. Para repetir una prueba, usa **Run workflow** en `main`. QA vence tras 24 horas si nadie lo promueve. Si QA ya está reservado por otra entrega, espera su limpieza antes de repetir el despliegue.
3. Después de revisar QA, pulsa **Review deployments → prod → Approve and deploy**. Al crear el servicio PROD con los mismos digests, GitHub solicita la eliminación de QA. Tras pasar la prueba de PROD empieza su ventana de revisión.
4. **ThinkAgora · AWS Environment Cleanup** revisa los vencimientos cada 10 minutos. La limpieza comienza en el siguiente turno disponible de GitHub Actions. También se puede ejecutar a mano. Con `owner` se limpia esa entrega aunque todavía no haya vencido. El identificador aparece en la salida del paso **Create and start QA** o **Create and start PROD**. Una ejecución antigua solo puede limpiar su propia entrega.

Por entorno, la limpieza elimina ECS, red, logs, RDS y el bucket de prueba. El script vacía únicamente objetos del prefijo `smoke/`. Si hay otros objetos, Terraform protege el bucket al rechazar su borrado. Las bases de estas entregas usan datos desechables y se eliminan sin snapshot final. El bucket de estado, el stack compartido, las rutas de Cloudflare y los logs de GitHub Actions permiten repetir y auditar el ciclo. La limpieza por caducidad también cubre fallos y cancelaciones mientras GitHub Actions siga ejecutando el workflow programado.

## Contrato de red

Cada entorno usa una tarea Fargate con frontend (8080), backend (8081), n8n (5678) y `cloudflared`. El security group de ECS carece de reglas de entrada. El túnel usa salida TCP 7844 y el frontend reenvía al backend dentro de la tarea. RDS queda en subredes privadas y admite PostgreSQL desde ECS en su entorno.

Al incorporar la aplicación real, conserva el contrato de validación y define una política propia para retener datos, workflows de n8n y credenciales de aplicación.
