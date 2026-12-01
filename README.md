# ThinkAgora

GitHub Actions construye las imágenes del piloto, las publica en Amazon ECR y despliega QA. El entorno protegido `prod` espera la aprobación antes de promover los mismos digests. Cloudflare Tunnel publica los dos frontends y Terraform conserva una VPC, ECS Fargate, un bucket de archivos y RDS PostgreSQL por entorno.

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

El flujo usa un repositorio público para las reglas de aprobación de GitHub Environments. Revisa el historial y los archivos preparados antes de publicarlos. Si el remoto está vacío y aún no hay commits locales, desde la carpeta del repo:

```powershell
git remote -v
git ls-remote --heads origin
git branch -M main
git add .gitattributes .gitignore .github README.md apps compose.smoke.yml infra/.gitignore infra/aws infra/n8n scripts/publish-aws-release.sh scripts/deploy-aws-release.sh
git diff --cached --name-only
git commit -m "Add ThinkAgora AWS infrastructure smoke test"
git push -u origin main
```

Si el remoto ya tiene historial, integra primero esos cambios con un clon o una rama de trabajo. Ve a **Settings → Environments** y crea `qa` y `prod`. En ambos, usa **Selected branches and tags** y añade una regla de tipo **Branch** para `main`. En `prod`, añade al responsable como **Required reviewer**. Activa **Prevent self-review** si el autor de la entrega debe esperar a otra persona. El workflow comprueba que ambos entornos permitan únicamente `main` y que `prod` tenga un revisor obligatorio.

### Al transferir el repositorio

Actualiza `origin` a la nueva URL y comprueba que GitHub Actions esté habilitado. Verifica que `qa` y `prod` sigan limitados a `main` y designa en `prod` un revisor con acceso en la cuenta de destino. Revisa desde la cuenta de destino los secretos y las variables de Actions asociados al repositorio. [Transferencia de repositorios](https://docs.github.com/en/repositories/creating-and-managing-repositories/transferring-a-repository)

Si AWS ya está configurado, actualiza `github_oidc_subject` con el nombre e ID del nuevo propietario y los datos vigentes del repositorio. Aplica el cambio de Terraform antes del primer despliegue desde la nueva cuenta para actualizar la confianza del rol de publicación y de los roles de QA y PROD. [Formato de OIDC](https://docs.github.com/en/actions/reference/security/oidc#immutable-subject-claims)

## 2. Configurar Cloudflare

1. Crea dos túneles administrados, uno para cada entorno. En cada túnel configura el hostname de la tabla con el destino `http://127.0.0.1:8080`. `cloudflared` correrá junto al frontend dentro de la misma tarea ECS.
2. En AWS Systems Manager → Parameter Store, crea `/thinkagora/cloudflare/qa` y `/thinkagora/cloudflare/prod` en `us-east-1`. Para cada parámetro elige **Standard**, **SecureString** y la clave administrada `alias/aws/ssm`. En **Value**, pega únicamente el token del túnel correspondiente, disponible en **Networking → Tunnels → Overview → Add a replica**. Guarda los ARN completos de los dos parámetros. ECS los usa para inyectar `TUNNEL_TOKEN` en `cloudflared` al iniciar la tarea. Si cambias un token, inicia una nueva tarea para que lo cargue. [Crear parámetros en AWS](https://docs.aws.amazon.com/systems-manager/latest/userguide/parameter-create-console.html)
3. Configura una aplicación de Cloudflare Access para QA con acceso para el equipo y una política **Service Auth** para GitHub Actions. Guarda `CF_ACCESS_CLIENT_ID` y `CF_ACCESS_CLIENT_SECRET` como secretos del entorno `qa` de GitHub. Si proteges PROD con Access, configura un token y sus secretos también en `prod`.
4. Verifica que los dos hostnames tengan cobertura HTTPS. Ambos son subdominios de primer nivel y quedan cubiertos por el certificado Universal SSL `*.mateoyunga.dev` cuando los registros están en modo Proxied. [Cobertura de Universal SSL](https://developers.cloudflare.com/ssl/edge-certificates/universal-ssl/limitations/)

## 3. Aprovisionar AWS

Necesitas Terraform 1.10 o posterior, AWS CLI v2 y una sesión autorizada. Verifica la cuenta antes de crear recursos.

```powershell
terraform version
aws --version
aws sts get-caller-identity
$region = 'us-east-1'
$accountId = aws sts get-caller-identity --query Account --output text
$stateBucket = "thinkagora-tfstate-$accountId-$region"
```

Si aún no tienes un bucket privado y versionado para el estado, créalo una sola vez:

```powershell
if ($region -eq 'us-east-1') {
    aws s3api create-bucket --bucket $stateBucket --region $region
} else {
    aws s3api create-bucket --bucket $stateBucket --region $region --create-bucket-configuration "LocationConstraint=$region"
}
aws s3api put-public-access-block --bucket $stateBucket --region $region --public-access-block-configuration 'BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true'
aws s3api put-bucket-versioning --bucket $stateBucket --region $region --versioning-configuration 'Status=Enabled'
```

Crea `infra/aws/thinkagora.auto.tfvars.json` con el formato siguiente. Usa los nombres exactos del repositorio y sus IDs de GitHub. Puedes consultarlos desde el clon con `gh api 'repos/{owner}/{repo}' --jq '{owner: .owner.login, owner_id: .owner.id, repo: .name, repo_id: .id}'`. Para un repositorio que conserva el formato anterior, la forma es `repo:OWNER/REPO:ref:refs/heads/main`. Si reutilizas un proveedor OIDC existente, añade `github_oidc_provider_arn` con su ARN. [Formato de OIDC](https://docs.github.com/en/actions/reference/security/oidc#immutable-subject-claims)

```json
{
  "region": "us-east-1",
  "github_oidc_subject": "repo:OWNER@OWNER_ID/REPO@REPO_ID:ref:refs/heads/main",
  "cloudflare_tunnel_parameter_arns": {
    "qa": "arn:aws:ssm:us-east-1:AWS_ACCOUNT_ID:parameter/thinkagora/cloudflare/qa",
    "prod": "arn:aws:ssm:us-east-1:AWS_ACCOUNT_ID:parameter/thinkagora/cloudflare/prod"
  }
}
```

Terraform deriva los sujetos OIDC de `qa` y `prod` del mismo identificador de repositorio. Actualiza este valor si transfieres el repo.

```powershell
terraform -chdir=infra/aws init -backend-config="bucket=$stateBucket" -backend-config="key=thinkagora/aws.tfstate" -backend-config="region=$region" -backend-config="use_lockfile=true"
terraform -chdir=infra/aws validate
terraform -chdir=infra/aws plan -out=thinkagora.tfplan
```

Revisa el plan antes de aplicarlo. Las bases RDS de QA y PROD se crean con este paso y pueden generar consumo aunque ECS esté en cero. Si aplicaste la configuración anterior, revisa en particular la retirada de los balanceadores, CodePipeline, CodeBuild y el bucket de entregas. Un bucket antiguo con objetos o versiones puede requerir limpieza antes de retirarlo.

Durante `terraform apply`, RDS genera y administra la contraseña del usuario maestro de cada entorno en un secreto de AWS Secrets Manager. Terraform toma automáticamente el ARN de cada secreto y lo referencia en la tarea ECS para inyectar `PGUSER` y `PGPASSWORD` en el backend del piloto. Los secretos de RDS se crean al aprovisionar las bases. [Credenciales administradas por RDS](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/rds-secrets-manager.html)

```powershell
terraform -chdir=infra/aws apply thinkagora.tfplan
terraform -chdir=infra/aws output -json release_settings
```

## 4. Promover la entrega

1. En GitHub, abre **Settings → Secrets and variables → Actions → Variables** y registra `AWS_REGION`, `AWS_PUBLISHER_ROLE`, `AWS_QA_DEPLOY_ROLE` y `AWS_PROD_DEPLOY_ROLE` con los valores de `release_settings`. El workflow omite la publicación hasta tener las cuatro variables.
2. Ejecuta **ThinkAgora AWS smoke release → Run workflow** en `main`, o integra un cambio en esa rama. Espera a que las verificaciones de QA terminen y abre QA desde su URL para la revisión manual.
3. En la ejecución de GitHub Actions, el revisor pulsa **Review deployments → prod → Approve and deploy**. Al terminar el despliegue, las comprobaciones de QA y PROD deben mostrar el mismo `release` y los tres resultados `s3`, `n8n` y `pgvector`. Los logs de la tarea están en CloudWatch, en `/ecs/thinkagora-qa` y `/ecs/thinkagora-prod`.

## Operación y contrato

- Por entorno hay una tarea con `frontend` (8080), `backend` (8081), `n8n` (5678) y `cloudflared`. El puerto de entrada web está disponible a través del túnel. El grupo de seguridad de ECS no tiene entrada desde internet. La IP pública de la tarea permite salida HTTPS y TCP 7844. RDS permanece en subredes privadas en un grupo de dos zonas.
- Conserva los contextos de compilación y el contrato de `/api/integration` al incorporar la aplicación. Para uso real, separa los permisos de la aplicación de la credencial administradora de RDS y persiste los workflows de n8n.
- El pipeline deja el entorno desplegado con una réplica. Para apagarlo entre pruebas, escala el servicio a cero. RDS sigue consumiendo mientras está disponible y se administra por separado. Para retirar el piloto, revisa `terraform -chdir=infra/aws plan -destroy`. Conserva el bucket de estado y considera el snapshot final de PROD.
