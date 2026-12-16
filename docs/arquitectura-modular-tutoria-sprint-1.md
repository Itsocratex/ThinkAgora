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

`LearningPathValidator` implementa las cinco operaciones deterministas requeridas por `LearningPathGraph` según `D11.5-v1`:

- `validateCandidate`: valida el candidato contra Zod y verifica `questionCount`, `optionsPerQuestion`, unicidad de IDs (fuentes, conceptos, preguntas y opciones), referencias válidas en `conceptIds`, `sourceIds` y `correctOptionId`, ausencia de `feedback`/`possibleMisconception` en la opción correcta y presencia obligatoria de ambos en cada distractor.
- `validateReport`: delega en `validateEvaluationReport` para comprobar la versión de rúbrica `D11.5-v1`, cobertura exacta 1:1 de `questionChecks` y `feedbackChecks` (sin evaluar `correctOptionId`), biyección 1:1 entre criterios en `0` e `issues` y validez de `GLOBAL.targets`.
- `planCorrection`: selecciona `FULL_REGENERATION` ante defectos estructurales o hallazgos `GLOBAL` no localizables; ante defectos localizables construye un plan `TARGETED` con objetivos validados y deduplicados, donde el reemplazo de una pregunta (`QUESTION`) absorbe los objetivos `FEEDBACK` de esa misma pregunta.
- `applyCorrection`: exige correspondencia exacta con `authorizedTargets` (rechaza objetivos ajenos, faltantes, duplicados, solapados o parches sobre `correctOptionId`) y fusiona los cambios atómicamente sobre una copia del candidato.
- `applyFallback`: produce reemplazos deduplicados con el texto de fallback determinista únicamente para los distractores reportados, rechazando referencias inválidas o dirigidas a la opción correcta.

### Flujo de preparación y estados de la sesión

1. `POST /sessions` valida asignatura y tema mediante `CatalogService`, crea `StudySession` en estado `PREPARING` con un `operationId` y `version = 1`, persiste el registro en `InMemorySessionRepository`, devuelve HTTP `202` e inicia de forma asíncrona `SessionPreparationService.startPreparation()`.
2. `SessionPreparationService` invoca `TutoringService.generateLearningPath()` → `LearningPathGraph.execute()`, ejecutando generación, validación estructural, evaluación con `D11.5-v1` y, si corresponde, la única ronda de corrección o fallback dentro de `PREPARING`.
3. Al finalizar, `SessionPreparationService` recarga la sesión y verifica `operationId` y `version` esperada antes de actualizar atómicamente el repositorio (descartando resultados tardíos u obsoletos): si el grafo aprueba el recorrido, `approveLearningPath()` transita la sesión a `AWAITING_ANSWER`; si el grafo falla, `failPreparation()` transita la sesión a `ERROR`.
4. `GET /sessions/:sessionId` devuelve la proyección pública generada por `SessionMapper` (sin exponer soluciones, justificaciones, feedback privado ni preguntas futuras) y no realiza llamadas al LLM.

### Manejo de fallos

- **Rechazo de propuesta:** un candidato estructuralmente inválido no llega al Evaluador; si vuelve a fallar tras la ronda de corrección termina en `INVALID_CANDIDATE`. Un informe inválido, incompleto o inconsistente del Evaluador termina de inmediato en `INVALID_REPORT` sin corrección ni fallback. Un parche fuera de `authorizedTargets` termina en `INVALID_CORRECTION`.
- **Corrección permitida:** se admite como máximo **1 ronda interna de corrección** por ejecución dentro del presupuesto compartido (`LlmBudget`: hasta 4 llamadas ordinarias y 1 reintento técnico compartido). Todo candidato corregido vuelve a pasar por validación estructural y evaluación completa; un informe anterior nunca autoriza publicación ni fallback sobre un candidato modificado.
- **Aplicación de fallback:** procede solo después de agotar la única ronda de corrección, cuando existe un informe vigente válido y completo con todos los criterios de pregunta y globales en `1` y persisten únicamente defectos aislados de `FEEDBACK`. Sustituye solo los distractores afectados y permite pasar la sesión a `AWAITING_ANSWER`.
- **Sesión en `ERROR`:** ante cualquier desenlace de error del grafo (`NOT_CONFIGURED`, `INVALID_INPUT`, `INVALID_CANDIDATE`, `INVALID_REPORT`, `INVALID_CORRECTION`, `PERSISTENT_DEFECTS`, `FALLBACK_REJECTED`, `BUDGET_EXHAUSTED`, `LLM_FAILURE`, `ORCHESTRATION_FAILURE`) o excepción no controlada, la sesión pasa a `ERROR` con código `LEARNING_PATH_GENERATION_FAILED` y nunca se expone como lista. Los fallos de configuración, credenciales, esquema inválido o falta de colaboradores quedan con `retryable: false`; el resto queda marcado con `retryable: true` (sujeto al límite de reintento manual).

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
