# Validación individual del Tutor · #80

El fixture `apps/backend/experiments/fixtures/variables-fundamentos.md` es una copia del Markdown original de Variables de «Potenciar Backend Con Codex», suministrado como adjunto para la tarea #80. Es material experimental pendiente de revisión pedagógica. El runner también acepta una ruta al mismo archivo.

Desde `apps/backend`:

```sh
npm run experiment:tutor -- T01
```

La ejecución preliminar muestra el SHA del material, los parámetros y la tarifa sin llamar a Claude. Después de confirmar créditos y autorización, configura `ANTHROPIC_API_KEY` en el entorno o en el `.env` local y añade `--run`:

```sh
npm run experiment:tutor -- T01 --run
npm run experiment:tutor -- T02 --run
npm run experiment:tutor -- T03 --run
npm run experiment:tutor -- T04 --run
```

T01 a T03 generan el recorrido con la misma entrada. T04 toma T01 como base por defecto. Sustituye deliberadamente un feedback por el texto de la opción correcta y solicita un reemplazo completo de la pregunta autorizada. Conserva su resultado en `T04-<versión-del-prompt>.json`. Para usar otro recorrido de base, pasa la ruta al Markdown y al JSON antes de `--run`.

Cada escenario registra una única ejecución en `apps/backend/experiments/results/tutor-v1/`, excluida de Git. Se guardan las salidas completas aceptadas por el esquema, los fallos normalizados, tokens disponibles, duración y costo estimado. Si faltan métricas de algún intento, el costo corresponde solo a los tokens reportados. Los límites por llamada y el reintento los controla el mismo `LlmService`.

El experimento usa Sonnet 4.6, 8192 tokens de salida y 60 000 tokens por ejecución. T03 usa 120 s por llamada para contrastar el timeout observado en T01 y T02. Los demás escenarios usan 60 s por llamada. El plazo experimental de 180 s se aplica mediante una instancia del mismo `LlmBudget` dentro del runner. En el Backend normal el plazo global parte de 90 s y es configurable hasta 240 s. La tarifa base es 3 USD por millón de tokens de entrada y 15 USD por millón de salida. A 8192 tokens de salida son 0,12288 USD por intento, más entrada. [Tarifa de Anthropic](https://platform.claude.com/docs/en/models/sonnet-4-6/overview)

Para la revisión humana, contrasta el plan, las justificaciones y las preguntas con la fuente. Revisa cobertura priorizada, progresión, reflexión, respuesta única, plausibilidad, narrativa y feedback indirecto y prudente. La revisión de estructura que registra el runner se limita al esquema y las cantidades o el alcance del reemplazo.

## Diagnóstico de salidas de Claude

Para preparar una repetición de T03, ejecuta `npm run experiment:tutor -- T03 --diagnostics`. El comando muestra la configuración sin enviar una petición. Para la siguiente ejecución autorizada, añade `--run`:

```sh
npm run experiment:tutor -- T03 --diagnostics --run
```

La evidencia se escribe en `apps/backend/experiments/results/tutor-v1/diagnostics/T03.json`, excluido de Git. Los T01–T03 originales se conservan en el directorio superior. Si el nuevo T03 es válido, T04 puede recibir la ruta a este JSON como recorrido base.

`diagnostics.attempts` registra por intento la configuración efectiva, latencia, causa y resultado, el mecanismo de salida estructurada, el código HTTP y el identificador de solicitud, cuando están disponibles. La evidencia incluye los metadatos de finalización cuando LangChain los entrega y permite distinguir fallos del proveedor, parsing de la respuesta, interrupciones comunicadas por Claude y validación Zod con ruta, código y motivo. Con `--diagnostics`, una salida inválida puede guardar archivos `invalid-output-attempt-<n>.json` bajo el ID de la ejecución dentro de `diagnostics/`. La captura extrae el contenido dirigido al esquema y excluye cuerpos de transporte y bloques de razonamiento. Consulta la [política de diagnóstico local](integracion-llm-sprint-1.md#diagnóstico-local-de-salidas-inválidas).

`usage.measured` contiene el consumo reportado por el proveedor. Si faltan esas métricas, `usage.status` es `UNKNOWN`. `reservedOutputTokens` y `accountedTokens` describen el presupuesto local y no constituyen una medición de facturación. El costo estimado se calcula solo con tokens reportados.
