# ThinkAgora

ThinkAgora es un tutor socrático virtual para estudiantes de la Escuela Politécnica Nacional (EPN). Es una aplicación web impulsada por inteligencia artificial generativa que acompaña a los estudiantes en el aprendizaje de sus asignaturas. El tutor plantea preguntas para que cada estudiante construya la respuesta con su propio razonamiento.

La propuesta permite estudiar cada tema con el material académico del docente, recibir ayuda progresiva, explorar otra forma de explicación cuando un concepto resulte difícil y comprobar lo aprendido.

## Arquitectura

![Arquitectura de ThinkAgora en AWS con entornos QA y PROD](docs/arquitectura-aws.png)

QA y PROD se despliegan en AWS en entornos separados. Cada uno usa ECS Fargate para el frontend, el backend, n8n y Cloudflare Tunnel, S3 para archivos y RDS PostgreSQL con pgvector. GitHub Actions valida los pull requests, despliega QA y requiere aprobación manual para promover la entrega a PROD.

Los hostnames configurados son [qa-thinkagora.mateoyunga.dev](https://qa-thinkagora.mateoyunga.dev) y [prod-thinkagora.mateoyunga.dev](https://prod-thinkagora.mateoyunga.dev). Los entornos se aprovisionan bajo demanda.

## Estado del proyecto

El [flujo de pruebas y despliegues](docs/etapa-2.md) integra Next.js y NestJS, verifica la conexión con n8n, S3 y pgvector, y ejecuta Playwright antes de promover los mismos digests a PROD. El procesamiento automático de archivos sigue pendiente.

## Catálogo de temas

`GET /subjects/sub_01/topics` devuelve HTTP 200 con los temas de Programación. Cada entrada tiene `id`, `name` y `description`.

```json
{
  "topics": [
    {
      "id": "topic_01",
      "name": "Variables",
      "description": "¿Cómo guarda y actualiza un programa un dato que cambia mientras se ejecuta?"
    },
    {
      "id": "topic_02",
      "name": "Condicionales",
      "description": "¿Cómo decide un programa qué camino tomar según una condición lógica?"
    },
    {
      "id": "topic_03",
      "name": "Bucles e interacción",
      "description": "¿Cómo repite un programa un bloque de instrucciones sin duplicar código?"
    },
    {
      "id": "topic_04",
      "name": "Funciones y parámetros",
      "description": "¿Cómo organizamos instrucciones reutilizables que reciben datos y devuelven un resultado?"
    }
  ]
}
```

Variables es el único tema con material académico y preparación del recorrido en Sprint 1.

## Prueba local

Ejecuta estos comandos en PowerShell desde la raíz del repositorio con Docker en marcha.

```powershell
docker compose -f compose.smoke.yml up --build -d --wait
Invoke-RestMethod http://localhost:8080/api/n8n-ping
docker compose -f compose.smoke.yml down
```
