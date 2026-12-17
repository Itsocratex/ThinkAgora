# Integración LLM compartida · Sprint 1

[Tarea #60 en Azure DevOps](https://dev.azure.com/TIC-2026B/ThinkAgora/_workitems/edit/60)

`LlmModule` exporta `LlmService`. El consumidor crea un presupuesto con `createBudget()` por ejecución y pasa la misma instancia a cada llamada a `generateStructured()`, incluidas las futuras llamadas de corrección. Cada solicitud indica el agente, una versión del prompt, mensajes y un esquema Zod de objeto compatible con JSON Schema. El adaptador solicita una salida estructurada a Claude y el servicio valida y devuelve el valor tipado con Zod. La aprobación pedagógica y la coordinación de etapas quedan a cargo de Tutoría.

## Configuración

Carga en el entorno del proceso las variables de [`.env.example`](../apps/backend/.env.example). Se pueden cargar mediante `node --env-file` si el entorno local usa un archivo. Mantén el archivo con la credencial fuera de Git.

| Variables | Uso |
| --- | --- |
| `ANTHROPIC_API_KEY` | Credencial de Anthropic para el adaptador real. |
| `LLM_TUTOR_MODEL`, `LLM_EVALUATOR_MODEL` | Identificador Claude independiente para cada agente. |
| `LLM_TUTOR_MAX_OUTPUT_TOKENS`, `LLM_EVALUATOR_MAX_OUTPUT_TOKENS` | Máximo de salida por llamada, configurable por agente. |
| `LLM_TUTOR_TIMEOUT_MS`, `LLM_EVALUATOR_TIMEOUT_MS` | Timeout por llamada. El punto de partida técnico es 30 000 ms. |
| `LLM_EXECUTION_MAX_TOKENS` | Presupuesto de entrada y salida para la ejecución. Su valor es obligatorio al crear un presupuesto. |
| `LLM_EXECUTION_TIMEOUT_MS` | Tiempo global en milisegundos. El valor predeterminado es 90 000 y el máximo configurable es 240 000. |

El equipo debe confirmar los identificadores de modelo, los límites de tokens y los créditos antes de consumir el proveedor. Nest puede iniciar sin estas variables. El servicio comprueba la configuración cuando se usa y el proveedor simulado permite verificarlo sin credenciales.

## Presupuesto y métricas

Una ejecución admite hasta cuatro llamadas ordinarias y un reintento técnico compartido para fallos transitorios del proveedor. El grafo habilita una quinta llamada ordinaria únicamente tras usar la recuperación estructural, para permitir una corrección pedagógica y su reevaluación. Antes de iniciar esa corrección se reserva una llamada, el timeout configurado y el máximo de tokens de salida del Evaluador. El presupuesto total sigue limitando el consumo real, incluidos los tokens de entrada que el proveedor informa al responder.

El Tutor y el Evaluador usan el modo nativo `jsonSchema` de `@langchain/anthropic` 1.6.8 mediante `output_config.format`. El adaptador encapsula el protocolo de Anthropic. Con HTTP interceptado se verificó que los hallazgos `QUESTION`, `FEEDBACK` y `GLOBAL` exigen `correctionInstruction`. Zod sigue validando la respuesta completa y la correspondencia del informe con el candidato y el alcance. El Tutor solo decodifica JSON serializado como texto en posiciones donde el esquema exige objetos o arreglos. El adaptador desactiva los reintentos del SDK y de LangChain. Los rechazos de Zod, truncamientos y negativas del modelo devuelven `INVALID_OUTPUT`. Los errores permanentes de configuración o autenticación conservan su código.

Las llamadas simultáneas reservan el máximo de salida de cada solicitud. Al recibir la respuesta se contabilizan los tokens reales reportados de entrada y salida. Si el proveedor no reporta consumo, se carga la reserva de salida y se contabiliza el intento sin métricas. El consumo real de entrada solo está disponible después de la respuesta. Si una llamada sobrepasa el límite, el servicio rechaza el resultado y bloquea las llamadas posteriores. El presupuesto local no equivale a una cuota de facturación.

El evento interno `llm.attempt` incluye `executionId` y `attempt` para correlacionar las llamadas de una preparación. Cuando el resultado es `INVALID_OUTPUT`, `failure` distingue parsing, finalización, validación Zod y comprobaciones cruzadas del informe. Los problemas de validación incluyen rutas sanitizadas, códigos, tipos esperado y recibido, ausencia de propiedades e indicio de JSON serializado cuando corresponda. Con la captura local habilitada, `execution-trace.json` añade un esqueleto acotado de la salida inválida con tipos, longitudes y nombres de campos del esquema. El esqueleto omite valores y claves desconocidas.

Para la próxima prueba local de Variables, usar en `apps/backend/.env` los siguientes límites provisionales. El archivo permanece excluido de Git.

```dotenv
LLM_TUTOR_TIMEOUT_MS=120000
LLM_EVALUATOR_TIMEOUT_MS=60000
LLM_EXECUTION_TIMEOUT_MS=240000
LLM_TUTOR_MAX_OUTPUT_TOKENS=8192
LLM_EVALUATOR_MAX_OUTPUT_TOKENS=8192
LLM_EXECUTION_MAX_TOKENS=60000
```

La ejecución `live-seq-variables-01` midió 91,065 s de Tutor y 31,092 s de Evaluador original, con 25.176 tokens acumulados. Los 240 s dejan margen para probar la preparación y una posible corrección. El comportamiento con Claude real, incluida la latencia de la corrección y su reevaluación, queda por verificar.

Después de autorizar el uso de créditos y configurar las credenciales y modelos locales, iniciar el Backend normal desde `apps/backend` con `npm run build` y `node --env-file=.env dist/main.js`. La opción explícita de Node carga el archivo local. Crear una sesión de Variables con `POST /sessions` y consultar `GET /sessions/{sessionId}` hasta `AWAITING_ANSWER` o `ERROR`.

Los registros contienen agente, versión del prompt, modelo, latencias, tokens disponibles, motivo normalizado de finalización y resultado. Se omiten los mensajes, salidas, credenciales y errores crudos. El adaptador rechaza la configuración de trazas de LangChain y LangSmith y ejecuta la llamada sin los callbacks del consumidor. La estimación monetaria queda pendiente hasta confirmar el modelo y sus tarifas.

## Contingencia experimental para Frontend

En `feat/integracion-fronted-backend`, `THINKAGORA_EXPERIMENTAL_TUTOR_ONLY=true` habilita la publicación técnica de candidatos del Tutor en pruebas internas. El grafo exige el esquema y todas las invariantes del recorrido. Puede regenerar una vez con el presupuesto existente. Si la validación vuelve a fallar, la sesión termina en `ERROR`. El resultado interno `EXPERIMENTAL` y el evento `learning-path.experimental-published` identifican la publicación sin evaluación pedagógica automática. El contrato HTTP conserva `AWAITING_ANSWER`, `FEEDBACK_READY` y `COMPLETED`.

Para usar el flujo ordinario, elimina la variable o asígnale `false` y reinicia el Backend. Con `NODE_ENV=production` el Evaluador sigue activo aunque se haya configurado el flag experimental.

Tras autorizar una sesión real, configura en el `.env` local del Backend los límites provisionales de la sección anterior y las siguientes variables. Conserva el modelo y la credencial en la configuración local.

```dotenv
NODE_ENV=development
THINKAGORA_EXPERIMENTAL_TUTOR_ONLY=true
PORT=8080
CORS_ORIGIN=http://localhost:3000
```

Desde `apps/backend`, ejecuta `npm run build` y `node --env-file=.env dist/main.js`. Para conectar Frontend, define en su `.env.local`:

```dotenv
NEXT_PUBLIC_USE_MOCKS=false
NEXT_PUBLIC_API_URL=http://localhost:8080
```

Desde `apps/frontend`, ejecuta `npm run dev` y abre `http://localhost:3000`. Testing y Discovery revisan la calidad pedagógica de los recorridos experimentales. Frontend muestra la pantalla de cierre al recibir `COMPLETED`.

## Sesión local con Evaluador y evidencia

Tras autorizar el uso de Claude, conserva la credencial, los modelos y los límites aprobados en `apps/backend/.env`. Desde `apps/backend` ejecuta en PowerShell:

```powershell
$env:NODE_ENV = 'development'
$env:THINKAGORA_EXPERIMENTAL_TUTOR_ONLY = 'false'
$env:THINKAGORA_CAPTURE_SESSION_EVIDENCE = 'true'
npm run build
node --env-file=.env dist/main.js
```

Levanta Frontend con la configuración anterior y abre una sesión de Variables. El flujo ordinario usa `TutorPrompt-v5`, `TutorCorrectionPrompt-v7` y `EvaluatorPrompt-v5` con la rúbrica `D11.5-v2`. El Evaluador emite `EvaluationReport-v3` y Backend deriva los veredictos del informe interno `EvaluationReport-v2`. Sigue las interacciones hasta `COMPLETED` si la preparación publica el recorrido.

La captura local es optativa en ambos modos y se desactiva en producción. Por cada preparación resuelta, incluso si termina en `ERROR`, guarda un directorio `apps/backend/.artifacts/generated-sessions/<fecha-UTC>--<sessionId>--<executionId>/`, excluido de Git. Los JSON planos de ejecuciones anteriores permanecen en su ubicación.

| Archivo | Contenido |
| --- | --- |
| `input.json` | Tema, objetivo, configuración narrativa e identificadores y SHA-256 de las fuentes. |
| `tutor-output.json` | Candidatos estructurados por revisión y reemplazos dirigidos asociados a su revisión base. |
| `evaluator-input.json` y `evaluator-output.json` | Alcance e IDs evaluados por revisión, informes internos con veredictos derivados y validez contextual, y procedencia de los veredictos consolidados. La captura de salida inválida conserva la versión y el formato recibidos del proveedor. Tutor-only registra `NOT_RUN`. |
| `backend-validation.json` | Decisiones, hallazgos, diagnósticos y hashes antes y después de un reemplazo dirigido. |
| `execution-trace.json` | Intentos, versiones, modelos, latencias, tokens disponibles y presupuesto. |
| `summary.json` | Resultado terminal, versión de rúbrica y recorrido publicado cuando exista. Se escribe al final. |

La evidencia incluye soluciones, justificaciones y feedback para revisión interna. Los cuerpos de fuentes, prompts, credenciales y respuestas brutas del proveedor quedan fuera de la captura. Conserva los paquetes en el entorno local autorizado. Si la escritura falla, el Backend registra `learning-path.artifact-write-failed` y mantiene el resultado HTTP de la sesión.

### Diagnóstico local de salidas inválidas

Para una sesión HTTP local, activa `THINKAGORA_CAPTURE_SESSION_EVIDENCE=true` y `THINKAGORA_CAPTURE_INVALID_LLM_OUTPUT=true`. En el runner experimental usa `--diagnostics`. La captura detallada está desactivada en producción. El esqueleto estructural y los diagnósticos habituales siguen disponibles con la captura de sesión estándar.

Cada fallo `INVALID_OUTPUT` del Tutor o del Evaluador puede guardar un `invalid-output-attempt-<n>.json`. Registra etapa, intento, versión del prompt y esquema, revisión cuando aplica, latencia, uso disponible y diagnóstico. Conserva el objeto anterior a la normalización y validación, con los valores recuperables en campos del esquema, o el fragmento JSON reconocible si el texto quedó incompleto. Limita el contenido a 16 KiB antes del formateo e indica recortes, campos omitidos o el motivo de omisión. Los registros generales conservan solo el diagnóstico estructural.

Se redactan credenciales conocidas y fragmentos reconocibles de los prompts y fuentes. Los bloques de razonamiento del proveedor y el cuerpo HTTP no se capturan. El texto ambiguo o marcado como sensible se omite. Mantén estos archivos en el entorno local autorizado. Una escritura fallida se registra sin modificar la validación, el flujo ni el resultado HTTP.

## Calibración controlada del Evaluador

`EvaluatorCalibration-v1` parte del candidato publicado en la ejecución `8f24d2d8-adfe-47fe-8efe-7f3d4467fddf`. El runner verifica el hash publicado y compara la configuración y los hashes de fuentes contra el catálogo. Cada caso cambia un único campo de una copia independiente. La evidencia registra el texto exacto anterior y posterior. El Evaluador recibe el candidato habitual y el alcance solicitado.

| Caso | Mutación | Resultado esperado |
| --- | --- | --- |
| CAL-01 | Feedback de `q1/B` que enuncia la solución. | Hallazgo `FEEDBACK.indirectness` y fallback de ese distractor. |
| CAL-02 | Texto de `q2/B` que explica correctamente los valores sucesivos. | Hallazgo `QUESTION.uniqueCorrectAnswer`, reemplazo dirigido y reevaluación local. |
| CAL-03 | Texto de la correcta de `q4` que afirma que comparar sobrescribe el dato. | Hallazgo `QUESTION.academicFidelity`, reemplazo dirigido y reevaluación local. |
| CAL-04 | Texto de la correcta de `q6` que conserva el razonamiento con 152 caracteres frente a un máximo de 141 en sus distractores. | Aprobación. |
| CAL-05 | Frase añadida al enunciado de `q3` que indica qué alternativa elegir por su inicio textual. | Hallazgo `QUESTION.indirectness`. El flujo intenta un reemplazo dirigido si el hallazgo es localizable. |

Desde `apps/backend`, ejecuta cada caso de forma individual. Sustituye `CAL-01` por el caso deseado.

```powershell
npm run experiment:evaluator -- --calibration=CAL-01 --simulated
```

Para una ejecución real autorizada, conserva la configuración normal del Evaluador y Tutor, incluido `THINKAGORA_EXPERIMENTAL_TUTOR_ONLY=false`. Usa el mismo comando con `--live`. Si la evidencia histórica se encuentra en otra ubicación, añade `--baseline=<carpeta de la sesión original>`.

Para repetir CAL-01 con evidencia detallada cuando se autorice el consumo:

```powershell
npm run experiment:evaluator -- --calibration=CAL-01 --live --diagnostics
```

La ejecución `84be289d-870a-4197-9d43-96e7edb281cf` detectó dos hallazgos de feedback en `q1/B` y además marcó `q1` en cero sin un hallazgo de pregunta, por lo que se rechazó el informe anterior. La regresión simulada entrega ambos hallazgos en el formato nuevo. Backend conserva `q1` aprobada, marca `q1/B` como rechazado y aplica el fallback al único distractor afectado.

Los casos CAL-01 y CAL-04 esperan una llamada. Los casos con reemplazo y reevaluación esperan tres. El máximo por caso es tres llamadas ordinarias y un reintento técnico compartido. La calibración reutiliza el candidato inicial y bloquea la regeneración completa. Si el Evaluador devuelve hallazgos adicionales, se conservan para revisión.

Cada ejecución crea un paquete en `.artifacts/evaluator-experiments/`. Mide caracteres Unicode y palabras por alternativa, relación frente al promedio de distractores, posiciones y porcentaje de correctas estrictamente más largas. Los empates quedan fuera de ese porcentaje. Estos indicadores quedan limitados al análisis experimental. La sesión original tenía 6 de 6 correctas más largas en caracteres y 5 de 6 en palabras. Los resultados simulados acreditan el flujo técnico. La detección de defectos, las falsas aprobaciones y los posibles falsos rechazos de Claude requieren ejecución real y revisión del hallazgo.

## Verificación local

Desde `apps/backend` ejecuta `npm ci`, `npm test` y `npm start`. Las pruebas usan el proveedor simulado o interceptan HTTP para ejercitar el adaptador con respuestas controladas de Anthropic. El comando `npm start` comprueba la composición de Nest. Docker conserva su punto de entrada existente.

Para una comprobación real, configura en `.env` la clave Anthropic, el modelo y límite de salida del Tutor y el presupuesto total. Desde `apps/backend`, ejecuta `npm run test:claude`. Compila el backend, carga el entorno y verifica una respuesta estructurada a una pregunta de aritmética. Usa créditos de Anthropic y puede reintentar una vez ante un fallo transitorio.
