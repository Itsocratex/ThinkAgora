# Arquitectura modular de la tutoría socrática · Sprint 1

[Tarea #78 en Azure DevOps](https://dev.azure.com/TIC-2026B/ThinkAgora/_workitems/edit/78)

## Base incorporada

El backend de tutoría se organiza como un monolito modular en NestJS. El módulo raíz carga `SessionsModule` y este incorpora el resto mediante importaciones explícitas.

| Módulo | Responsabilidad diseñada para el Sprint 1 | Servicio previsto | Dependencias directas |
| --- | --- | --- | --- |
| `CatalogModule` | Proveer asignaturas, temas y material académico preconfigurado. | `CatalogService` entrega a sesiones el material asociado al tema. | Ninguna. |
| `SessionsModule` | Coordinar la creación, preparación e interacción de una sesión y controlar la consistencia de `StudySession`. | `SessionsService` consulta el catálogo, solicita el recorrido y aplica los cambios válidos al agregado. La operación y el almacenamiento quedan bajo el módulo. | `CatalogModule`, `TutoringModule`. |
| `TutoringModule` | Preparar y evaluar el recorrido y la retroalimentación por distractor a partir del material recibido. | El servicio de preparación devuelve un resultado evaluado a sesiones. Tutor, Evaluador, grafo, prompts, rúbricas y validación son internos. | `LlmModule`. |
| `LlmModule` | Encapsular el acceso al proveedor, los tiempos de espera y las métricas de sus llamadas. | El servicio de acceso al modelo ofrece a tutoría una interfaz independiente del proveedor. | Ninguna dentro del backend. |

El código inicial declara los cuatro módulos y sus importaciones. Las interfaces descritas en la tabla se incorporarán al implementar las capacidades correspondientes.

## Decisiones aplicadas al diseño

- **D05 y D09 · Sesión.** `StudySession` separa el recorrido aprobado, el progreso y las elecciones del estado de preparación. El diseño prevé almacenamiento en memoria, escrituras atómicas por versión esperada y un identificador de preparación para descartar resultados de operaciones vencidas o sustituidas.
- **D06 · Composición.** Sesiones coordina el flujo y entrega a tutoría el material consultado. Tutoría devuelve el resultado de preparación. El módulo LLM encapsula el acceso al proveedor y carece de dependencias sobre la sesión o el catálogo.
- **D07 y D09 · Preparación.** El diseño revisado concentra en `PREPARING` la generación y evaluación del recorrido y del feedback por distractor. La generación en dos etapas queda como variante experimental durante la preparación. La interacción utiliza el feedback ya aprobado.
- **D08 y D09 · Contrato con Frontend.** El backend publica la pregunta activa, confirma la elección y conserva el control de soluciones y progreso. Las confirmaciones son deterministas y el polling se limita a la preparación. El contrato sigue sujeto al acuerdo con Frontend.
- **D10 · Pendiente de confirmación.** El registro de decisiones consultado consolida el diseño hasta D09 y deja D10 abierta. Esta base aplica las decisiones documentadas hasta D09.

El diseño toma como fuente `docs/arquitectura.md`, `docs/decisiones/README.md` y el diagrama modular inicial del repositorio de planificación `thinkagora-backend-lab`, junto con el chat «Potenciar Backend Con Codex». La arquitectura extendida queda como referencia de evolución.

## Cableado de Tutoría y preparación de sesiones

### Integración de `TutoringModule`

`TutoringModule` registra `TutorAgent`, `EvaluatorAgent`, `LearningPathValidator`, `LearningPathGraph` y `TutoringService`. El token `LEARNING_PATH_COLLABORATORS` se resuelve mediante `useFactory`, inyectando los tres colaboradores reales (`{ tutor: TutorAgent, evaluator: EvaluatorAgent, validation: LearningPathValidator }`) dentro de `LearningPathGraph`. `TutoringService` actúa como fachada sobre `LearningPathGraph.execute()` para que `SessionsModule` dependa de una sola operación pedagógica (`generateLearningPath`).

### Responsabilidad de `LearningPathValidator`

`LearningPathValidator` implementa las operaciones deterministas requeridas por `LearningPathGraph` para `D11.5-v2`.

- `validateCandidate`: valida el candidato contra Zod y verifica `questionCount`, `optionsPerQuestion`, unicidad de IDs (fuentes, conceptos, preguntas y opciones), referencias válidas en `conceptIds`, `sourceIds` y `correctOptionId`, ausencia de `feedback`/`possibleMisconception` en la opción correcta y presencia obligatoria de ambos en cada distractor.
- `EvaluatorAgent` valida la cobertura de preguntas, distractores y criterios globales de la salida `EvaluationReport-v3`. Después deriva el informe interno `EvaluationReport-v2`. `validateReport` sigue verificando en el grafo la revisión, el alcance y la correspondencia entre veredictos y hallazgos.
- `planCorrection` selecciona `FULL_REGENERATION` ante defectos estructurales o hallazgos `GLOBAL` no localizables. Para `TARGETED`, proyecta los hallazgos a `authorizedQuestionIds` y registra un solo ID por pregunta afectada.
- `applyCorrection` exige exactamente un reemplazo completo por ID autorizado. Rechaza reemplazos faltantes, duplicados o ajenos y conserva el orden y las preguntas restantes.
- `applyFallback`: produce reemplazos deduplicados con el texto de fallback determinista únicamente para los distractores reportados, rechazando referencias inválidas o dirigidas a la opción correcta.

### Flujo de preparación y estados de la sesión

1. `POST /sessions` valida asignatura y tema mediante `CatalogService`, crea `StudySession` en estado `PREPARING` con un `operationId` y `version = 1`, persiste el registro en `InMemorySessionRepository`, devuelve HTTP `202` e inicia de forma asíncrona `SessionPreparationService.startPreparation()`.
2. `SessionPreparationService` invoca `TutoringService.generateLearningPath()` → `LearningPathGraph.execute()`. El grafo admite una recuperación estructural antes de la evaluación inicial con `D11.5-v2` y una ronda independiente de corrección pedagógica.
3. Al finalizar, `SessionPreparationService` recarga la sesión y verifica `operationId` y `version` esperada antes de actualizar atómicamente el repositorio (descartando resultados tardíos u obsoletos): si el grafo aprueba el recorrido, `approveLearningPath()` transita la sesión a `AWAITING_ANSWER`; si el grafo falla, `failPreparation()` transita la sesión a `ERROR`.
4. `GET /sessions/:sessionId` devuelve la proyección pública generada por `SessionMapper` (sin exponer soluciones, justificaciones, feedback privado ni preguntas futuras) y no realiza llamadas al LLM.

### Manejo de fallos

- **Rechazo de propuesta:** un candidato estructuralmente inválido queda fuera de la evaluación. Si vuelve a fallar tras la ronda de corrección, termina en `INVALID_CANDIDATE`. Un informe inválido, incompleto o inconsistente del Evaluador termina en `INVALID_REPORT`. Una lista que no coincide con `authorizedQuestionIds` termina en `INVALID_CORRECTION`. El evento interno `learning-path.correction-rejected` conserva el ID de ejecución, la etapa, el modo, la revisión y códigos o conteos disponibles. La respuesta HTTP conserva el error público vigente.
- **Corrección permitida:** una recuperación estructural y una corrección pedagógica comparten el presupuesto. Normalmente hay hasta cuatro llamadas ordinarias, con una quinta disponible si se usa la recuperación estructural. Sigue vigente el único reintento técnico compartido. La corrección pedagógica requiere presupuesto reservado para verificarla. El candidato se valida y se evalúa nuevamente antes de publicar.
- **Aplicación de fallback:** exige un candidato estructuralmente válido y un informe vigente, completo y válido, con todos los criterios de pregunta y globales en `1`. Tras la evaluación inicial se admite únicamente cuando todos los defectos de `FEEDBACK` corresponden al mismo distractor. Sustituye solo ese texto y permite publicar sin consumir la ronda ni reevaluar. Con más distractores afectados o defectos de pregunta o globales se mantiene la ronda de corrección y reevaluación. Tras la reevaluación se conserva el fallback para los defectos residuales de feedback elegibles.
- **Diagnóstico de evaluación:** `learning-path.evaluation-decision` registra la ejecución, revisión, ronda, etapa, decisión, código y motivo interno. Incluye conteos por ámbito y criterio del informe vigente validado y cantidades de distractores afectados y sustituidos cuando corresponda. El evento omite prompts, contenido académico, respuestas brutas y credenciales.
- **Sesión en `ERROR`:** ante cualquier desenlace de error del grafo (`NOT_CONFIGURED`, `INVALID_INPUT`, `INVALID_CANDIDATE`, `INVALID_REPORT`, `INVALID_CORRECTION`, `PERSISTENT_DEFECTS`, `FALLBACK_REJECTED`, `BUDGET_EXHAUSTED`, `LLM_FAILURE`, `ORCHESTRATION_FAILURE`) o excepción no controlada, la sesión pasa a `ERROR` con código `LEARNING_PATH_GENERATION_FAILED` y nunca se expone como lista. Los fallos de configuración, credenciales, esquema inválido o falta de colaboradores quedan con `retryable: false`; el resto queda marcado con `retryable: true` (sujeto al límite de reintento manual).

### Informe compacto y calibración

`EvaluatorPrompt-v5` emite `EvaluationReport-v3` con la semántica de los 17 criterios de `D11.5-v2`. Declara `evaluatedQuestionIds`, `evaluatedDistractors` y `evaluatedGlobalCriteria` y devuelve únicamente hallazgos bloqueantes en `issues`. El Backend comprueba que cada elemento solicitado figure exactamente una vez y deriva los veredictos por ámbito. Para seis preguntas y cuatro alternativas, los 27 veredictos binarios existen en el informe interno. Dos hallazgos de feedback sobre un mismo distractor lo rechazan una sola vez y dejan vigente el veredicto de la pregunta.

Los [casos de calibración](../apps/backend/experiments/fixtures/evaluator-calibration-references.json) incluyen Q5 de `dd1ce0a0` y un control sintético de revelación explícita. La ejecución histórica atribuyó a la pregunta una pista por mencionar los valores previos. El resultado esperado en la nueva política es que esa mención sea válida si el estudiante todavía debe interpretar qué conservó la variable. El control explicita la conclusión y sí espera un hallazgo de `QUESTION.indirectness`. Los veredictos esperados se verifican con mocks. Falta comprobar cómo los aplica Claude.

Para corregir, el Tutor recibe las preguntas autorizadas, sus hallazgos y el contexto académico y conceptual. Backend verifica orden, cantidades, conceptos, referencias, plan, escenario y hashes SHA-256 de preguntas intactas. Una reevaluación `LOCAL` incluye las preguntas modificadas y sus distractores, con un resumen de las restantes y los tres criterios globales. Se conservan veredictos de preguntas y feedback únicamente para preguntas intactas. Los globales provienen siempre de la última evaluación. Si la evaluación previa detectó afectación global o se regeneró el recorrido, la reevaluación es `FULL`. Una corrección sin cambios verificables termina en `PERSISTENT_DEFECTS`.

### Contrato de salida del Tutor

`TutorPrompt-v5` y `TutorCorrectionPrompt-v7` usan `correctOption` y `distractors`. El Backend reconstruye `options` y `correctOptionId`, distribuye de forma aleatoria y equilibrada las posiciones antes de evaluar, y mantiene la posición de la respuesta en los reemplazos dirigidos. Cada alternativa conserva su ID, texto y feedback asociado. Frontend presenta las letras según el orden recibido y envía el ID seleccionado.

El Tutor busca alternativas comparables en extensión, estructura y detalle. El Evaluador exige una pista observable que permita acertar sin comprender el concepto para rechazar `QUESTION.indirectness`. La extensión se mide solo en los [experimentos de calibración](integracion-llm-sprint-1.md#calibración-controlada-del-evaluador).

Si el catálogo define el escenario, el Tutor lo recibe como contexto y el Backend incorpora únicamente el título y la descripción acordados. En el flujo narrativo dinámico el Tutor aporta también las correspondencias y las limitaciones.

## Verificación local y automatizada

Desde `apps/backend`, con Node.js 24 y npm:

```sh
npm ci
npm run build
npm start
```

`npm start` inicializa el contexto de NestJS y levanta el servidor HTTP en el puerto configurado (`PORT`, por defecto `8080`) con los endpoints implementados del incremento `#56`–`#58`:

- `GET /health`
- `GET /subjects`
- `GET /subjects/:subjectId/topics`
- `POST /sessions` (devuelve `202 PREPARING` e inicia la preparación asíncrona mediante `TutoringService`)
- `GET /sessions/:sessionId` (expone la proyección pública de `StudySession` con `Cache-Control: no-store`)

Los endpoints de interacción del estudiante (`POST /sessions/:sessionId/answers`, `POST /sessions/:sessionId/advance`, `GET /sessions/:sessionId/questions/:questionId` y `POST /sessions/:sessionId/retry`) continúan pendientes para los siguientes incrementos. El contenedor (`Dockerfile`) y las verificaciones de integración con n8n siguen usando `server.mjs` y `aws-smoke.mjs` mientras DevOps coordina la transición de despliegue al servidor NestJS.

### Pruebas ejecutadas (con `MockLlmProvider`)

- **Tipado y compilación:** `npx tsc --noEmit -p tsconfig.json` y `npm run build` aprobados (código de salida `0`).
- **Pruebas específicas del cableado, validador, grafo y recorrido HTTP:** `node --test test/learning-path.validator.test.cjs test/learning-path.graph.test.cjs test/catalog-sessions.unit.test.cjs test/catalog-sessions.http.test.cjs` — **43/43 aprobadas** (0 fallos).
- **Suite completa del backend:** `npm test` — **183/183 aprobadas** (0 fallos).

Todas las pruebas anteriores utilizan `MockLlmProvider` o `fetch` interceptado sin consumo de créditos. Acreditan la integración de módulos, el cableado real de `TutoringModule`, las reglas deterministas de `LearningPathValidator`, los estados de `StudySession` y el contrato HTTP, pero **no** sustituyen la validación con Claude real ni la revisión pedagógica humana, que permanecen pendientes.
