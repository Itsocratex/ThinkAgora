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
| `LLM_EXECUTION_TIMEOUT_MS` | Tiempo global en milisegundos, con un máximo provisional de 90 000 ms. |

El equipo debe confirmar los identificadores de modelo, los límites de tokens y los créditos antes de consumir el proveedor. Nest puede iniciar sin estas variables. El servicio comprueba la configuración cuando se usa y el proveedor simulado permite verificarlo sin credenciales.

## Presupuesto y métricas

Una ejecución admite hasta cuatro llamadas ordinarias y un reintento técnico compartido para fallos transitorios del proveedor, incluidos los límites de tasa y el timeout mientras se espera su respuesta. El adaptador desactiva los reintentos del SDK y de LangChain. Si Zod rechaza la respuesta, lanza un error o agota el tiempo restante, el servicio devuelve `INVALID_OUTPUT` al consumidor y conserva el reintento técnico. Las salidas truncadas y las negativas del modelo también devuelven `INVALID_OUTPUT`. Los errores permanentes de configuración o autenticación se propagan con su código original. El timeout de cada llamada queda acotado por el tiempo global restante.

Las llamadas simultáneas reservan el máximo de salida de cada solicitud. Al recibir la respuesta se contabilizan los tokens reales reportados de entrada y salida. Si el proveedor no reporta consumo, se carga la reserva de salida y se contabiliza el intento sin métricas. El consumo real de entrada solo está disponible después de la respuesta. Si una llamada sobrepasa el límite, el servicio rechaza el resultado y bloquea las llamadas posteriores. El presupuesto local no equivale a una cuota de facturación.

Los registros contienen agente, versión del prompt, modelo, latencias, tokens disponibles, motivo normalizado de finalización y resultado. Se omiten los mensajes, salidas, credenciales y errores crudos. El adaptador rechaza la configuración de trazas de LangChain y LangSmith y ejecuta la llamada sin los callbacks del consumidor. La estimación monetaria queda pendiente hasta confirmar el modelo y sus tarifas.

## Verificación local

Desde `apps/backend` ejecuta `npm ci`, `npm test` y `npm start`. Las pruebas usan el proveedor simulado o interceptan HTTP para ejercitar el adaptador con respuestas controladas de Anthropic. El comando `npm start` comprueba la composición de Nest. Docker conserva su punto de entrada existente.

Para una comprobación real, configura en `.env` la clave Anthropic, el modelo y límite de salida del Tutor y el presupuesto total. Desde `apps/backend`, ejecuta `npm run test:claude`. Compila el backend, carga el entorno y verifica una respuesta estructurada a una pregunta de aritmética. Usa créditos de Anthropic y puede reintentar una vez ante un fallo transitorio.
