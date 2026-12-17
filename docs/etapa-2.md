# Pruebas y despliegues de ThinkAgora

## Antes de integrar en main

1. Mantener `Validate PR` como comprobación obligatoria de GitHub para `develop` y `main`. Seleccionar únicamente la rama `main` en las políticas de despliegue de `qa`, `prod` y `prod-recreate`. Crear y restringir `prod-recreate` antes de habilitar su rol OIDC. En `prod`, establecer a `JuliaanCZ` como único revisor obligatorio. El flujo consulta además el historial de aprobaciones.
2. Definir la variable de repositorio `PROD_OPERATORS` con una lista JSON de cuentas autorizadas por el propietario. La recreación comprueba tanto al iniciador original como a quien reejecuta. Configurar los secretos de Cloudflare `CF_ACCESS_CLIENT_ID` y `CF_ACCESS_CLIENT_SECRET` en QA y, si PROD requiere Access, en ambos entornos de producción.
3. En Parameter Store, crear los siguientes parámetros bajo **cada** prefijo `/thinkagora/llm/qa/` y `/thinkagora/llm/prod/`. Usar SecureString con la clave administrada de SSM para `ANTHROPIC_API_KEY`. No incluir valores en Terraform ni en el repositorio.

   - `ANTHROPIC_API_KEY`
   - `LLM_TUTOR_MODEL`, `LLM_TUTOR_MAX_OUTPUT_TOKENS`, `LLM_TUTOR_TIMEOUT_MS`
   - `LLM_EVALUATOR_MODEL`, `LLM_EVALUATOR_MAX_OUTPUT_TOKENS`, `LLM_EVALUATOR_TIMEOUT_MS`
   - `LLM_EXECUTION_MAX_TOKENS`, `LLM_EXECUTION_TIMEOUT_MS`

   Para OpenRouter, configurar ambos modelos como `anthropic/claude-sonnet-4.6:floor` y guardar la clave de OpenRouter de cada entorno en su parámetro `ANTHROPIC_API_KEY` existente en la definición de ECS. El adaptador usa la API Messages de OpenRouter y prioriza el precio entre proveedores compatibles. Con identificadores `claude-...` se utiliza Anthropic directamente. No mezclar servicios entre agentes porque comparten una credencial.

   Elegir modelos y presupuestos validados por el equipo. ECS inyecta los valores al arrancar el backend. El frontend usa `/api` y reenvía a NestJS dentro de la misma tarea.
4. Revisar y aplicar el plan de `shared` en el estado compartido existente antes del primer despliegue. Comprobar permisos de los roles de ejecución y las políticas del registro. Sincronizar las variables de GitHub con `terraform output -json release_settings`, incluida `AWS_PROD_RECREATE_ROLE`. Conservar los digests de las entregas verificadas en ECR.

## Pull requests y evidencias

Los trabajos de infraestructura, backend, frontend y navegador alimentan `Validate PR`. Si alguno falla o queda omitido, el control falla. El backend usa Node 24 y `npm run test:ci`, con una compilación, JUnit y LCOV del JavaScript ejecutado en `dist`. El frontend comprueba ESLint y el build. Playwright ejecuta en trabajos separados la interfaz simulada, una sesión con comprobaciones HTTP y el ensayo de los 24 casos con la API real, sin claves de Anthropic.

Para reproducir el recorrido integrado desde la raíz con Bash y Node 24, deja libres los puertos 3100 y 8081.

```bash
npm ci --prefix apps/backend
npm run build --prefix apps/backend
npm ci --prefix apps/frontend
NEXT_PUBLIC_USE_MOCKS=false NEXT_PUBLIC_API_URL=/api npm run build --prefix apps/frontend
cd qa
npm ci
npx playwright install --with-deps chromium --only-shell
MODO_CI=integracion BASE_URL=http://127.0.0.1:3100 npm test
```

Para ensayar los 24 casos en local tras esos pasos, usa un directorio de resultados limpio y los siguientes valores ficticios. Solo la URL local indicada activa los servidores del ensayo.

```bash
MODO_CI=qa BASE_URL=http://127.0.0.1:3100 CF_ACCESS_CLIENT_ID=local CF_ACCESS_CLIENT_SECRET=local npm test -- recorrido.spec.ts
```

En Actions, descargar el artefacto Allure y abrir `index.html`. Se conserva un historial de hasta 30 ejecuciones por PR y modo, y otro para QA real. Cada informe e historial se publica por 30 días. Si falta la ejecución anterior, se indica el inicio de una nueva línea base. Los resultados nativos alimentan Allure una vez. JUnit y LCOV quedan para intercambio.

## Entrega, reuniones y limpieza

- Un push a `main` o una ejecución manual de AWS Deployment desde esa rama publica las imágenes y reserva QA. Verificar las versiones del frontend y backend y las sondas de S3, n8n y pgvector precede al consumo del modelo.
- QA dura 24 horas desde su verificación técnica. El trabajo de aceptación ejecuta `recorrido.spec.ts` en serie. El manifiesto `qa/criticos.json` exige los 24 casos, incluidas las capturas y las observaciones exploratorias. La revisión humana de las anotaciones sigue a cargo del equipo. Se bloquea la séptima solicitud de sesión. Los casos pendientes y las variantes adicionales quedan fuera. Un fallo, omisión, cambio de reserva o informe incompleto bloquea PROD. Consultar los índices y `entrega.json` en el artefacto de QA.
- La aprobación de Julián inicia el primer PROD con los mismos digests. Se vuelve a comprobar la reserva de QA. Solo tras verificar PROD y marcarlo listo se guarda `thinkagora/verified/<id>.json` en el bucket de estado. Entonces se solicita la limpieza de QA. Si falla el primer PROD se intenta retirar solo esa reserva de PROD y se conserva el vencimiento original de QA.
- Para una reunión, ejecutar **Recrear PROD** desde `main` con el ID completo del primer PROD verificado. El flujo comprueba el registro, la aprobación original y ECR. Si no puede verificarlos, falla sin reservar. No recompila ni ejecuta QA. Las sesiones se inician vacías. Para revocar la recreación, un administrador puede retirar el objeto vigente del registro conservando sus versiones de auditoría.
- Para apagar, ejecutar **AWS Environment Cleanup** desde `main`, seleccionar el entorno e introducir el ID de su reserva actual, por ejemplo `49725811375-1`. Una recreación tiene su propio ID. Sin ID solo se procesan reservas vencidas. La ventana predeterminada de PROD es de 60 minutos. La revisión diaria se programa a las 08:17 UTC (03:17 de Ecuador continental). Los recursos siguen generando coste hasta su eliminación efectiva. Los logs de CloudWatch tienen 14 días de retención.

Para verificar sin AWS, ejecutar `bash scripts/tests/release.sh` con jq y `terraform -chdir=infra/aws test` tras inicializar con `-backend=false` en una copia de pruebas.
