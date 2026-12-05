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

## Verificación local

Desde `apps/backend`, con Node.js 24 y npm:

```sh
npm ci
npm run build
npm start
```

`npm start` inicializa el contexto de NestJS y lo cierra. Esto comprueba la composición de los módulos sin abrir un puerto. Con `npm run start:dev`, el observador recompila al guardar cambios en TypeScript y vuelve a comprobar el arranque tras cada compilación exitosa. Se detiene con `Ctrl+C`. El contenedor y las verificaciones actuales de integración con n8n siguen usando `server.mjs` y `aws-smoke.mjs`. Queda pendiente acordar la integración HTTP y de despliegue junto con el incremento que la requiera.
