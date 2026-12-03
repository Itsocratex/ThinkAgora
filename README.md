# ThinkAgora

ThinkAgora es un tutor socrático virtual para estudiantes de la Escuela Politécnica Nacional (EPN). Es una aplicación web impulsada por inteligencia artificial generativa que acompaña a los estudiantes en el aprendizaje de sus asignaturas. El tutor plantea preguntas para que cada estudiante construya la respuesta con su propio razonamiento.

La propuesta permite estudiar cada tema con el material académico del docente, recibir ayuda progresiva, explorar otra forma de explicación cuando un concepto resulte difícil y comprobar lo aprendido.

## Arquitectura

![Arquitectura de ThinkAgora en AWS con entornos QA y PROD](docs/arquitectura-aws.png)

QA y PROD se despliegan en AWS en entornos separados. Cada uno usa ECS Fargate para el frontend, el backend, n8n y Cloudflare Tunnel, S3 para archivos y RDS PostgreSQL con pgvector. GitHub Actions valida los pull requests, despliega QA y requiere aprobación manual para promover la entrega a PROD.

Los hostnames configurados son [qa-thinkagora.mateoyunga.dev](https://qa-thinkagora.mateoyunga.dev) y [prod-thinkagora.mateoyunga.dev](https://prod-thinkagora.mateoyunga.dev). Los entornos se aprovisionan bajo demanda.

## Estado del proyecto

La implementación actual valida la infraestructura y la comunicación entre servicios. El flujo de n8n es una prueba de conexión. El tutor y el procesamiento automático de archivos quedan pendientes de implementación.

## Prueba local

Ejecuta estos comandos en PowerShell desde la raíz del repositorio con Docker en marcha.

```powershell
docker compose -f compose.smoke.yml up --build -d --wait
Invoke-RestMethod http://localhost:8080/api/n8n-ping
docker compose -f compose.smoke.yml down
```
