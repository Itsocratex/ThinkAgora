# Pruebas funcionales (Playwright)

Pruebas de caja negra del Sprint 1: solo usan lo que la pantalla muestra. Casos y resultados esperados salen del guion
de pruebas v1.4. Cubren las tareas #88, #89, #91 y #93.

## Requisitos

- Node 24.
- Playwright 1.65.1 (lo instala `npm ci`) con Chromium.

## Modo local, con datos simulados

Levanta el frontend de `../apps/frontend` con `NEXT_PUBLIC_USE_MOCKS=true`. No necesita claves, backend ni saldo.
El puerto 3000 debe estar libre: si ya hay un servidor ahí, las pruebas usan ese.

Desde un checkout limpio, en la raíz del repositorio:

```sh
npm ci --prefix apps/frontend
cd qa
npm ci
npx playwright install --with-deps chromium
npx playwright test
```

Resultado esperado: **27 pasan y 8 se omiten** (casos que piden datos o condiciones de QA).

Este modo comprueba que las pruebas y la interfaz encajan. **No es resultado del producto.**

## Contra QA desplegado

El flujo de [entregas](../docs/etapa-2.md) inicia la aceptación tras verificar QA. Para repetirla a mano, coordina primero el consumo.

Instalar como arriba (sin las dependencias del frontend), definir las variables y correr desde `qa/`:

```sh
export BASE_URL="https://qa-thinkagora.mateoyunga.dev"
export CF_ACCESS_CLIENT_ID="<client-id>"
export CF_ACCESS_CLIENT_SECRET="<client-secret>"
export DESPLIEGUE="<commit desplegado>"
npx playwright test
```

En PowerShell, `$env:BASE_URL = "..."` en lugar de `export`.

- **Cada sesión consume la API del tutor.** El recorrido de aceptación abre seis, en serie y sin reintentos automáticos.
- Las credenciales de Cloudflare solo se envían al host de `BASE_URL`. Con ellas **no se graban trazas**, porque las
  guardarían.
- Si QA usa el backend sin evaluador (`THINKAGORA_EXPERIMENTAL_TUTOR_ONLY=true`), anotarlo junto a los resultados.

## Qué ejecutar en cada modo

| Modo | Cuándo | Comando | Sesiones |
| --- | --- | --- | --- |
| Local | En cada PR | `npx playwright test` | Ninguna |
| Ensayo | En cada PR con NestJS local y proveedor simulado | [Instrucciones](../docs/etapa-2.md) | 6 locales |
| QA | Tras verificar la entrega | `npx playwright test recorrido.spec.ts` | 6 |
| QA, con variantes | Solo si el equipo aprueba el gasto | `SESIONES_EXTRA=1 npx playwright test` | hasta 16 |

Por tarea: `npx playwright test --grep "@88"` (también `@89`, `@91`, `@93`). Contra QA conviene correr todo de una vez:
por separado se repiten sesiones (solo `@91` abre 4 y solo `@93` abre 6).

| Etiqueta | Tarea |
| --- | --- |
| `@88` | Selección y cambio de tema |
| `@89` | Presentación del escenario de Variables |
| `@91` | Captura de las primeras preguntas de cuatro sesiones |
| `@93` | Alternativas, cambio de selección y envío |

## Juez IA (#90 y #92)

Compara, como lo vería el estudiante, las primeras preguntas de dos sesiones con el mismo tema. Se corre desde `qa/`,
a mano, en el equipo de QA: necesita `OPENAI_API_KEY` en la terminal y no forma parte del pipeline. Sin `--live` no
llama a OpenAI ni lee la clave.

```sh
node juez/calibrar.mjs            # muestra qué enviaría
node juez/calibrar.mjs --live     # dos controles (CAL01 y CAL02), menos de 1 centavo
node juez/comparar.mjs <corrida>  # revisa los pares S1-S2 y S3-S4 de evidencias/<corrida>/
node juez/comparar.mjs <corrida> --live
```

- Solo compara si hay una calibración superada con la rúbrica actual. Cambiar la rúbrica o los controles obliga a
  calibrar otra vez.
- Las capturas salen de una corrida de `recorrido.spec.ts`. Para usar las de QA, descargar su artefacto y copiar la
  carpeta de la corrida a `evidencias/`. No abre sesiones nuevas.
- Un par no es comparable, y no se envía, si falta una captura o si difieren el tema, el despliegue, la fuente, el
  escenario, el origen, la fase o la posición, o si es la misma sesión.
- Además del juez, `comparar.mjs` revisa por código, sin costo, si **una sola alternativa repite palabras de la
  pregunta** y lo anota como «Aviso de redacción». El modelo no detectó ese patrón al calibrarlo (16/12).
- El dictamen no es el resultado: QA coteja las citas con las pantallas antes de registrarlo.

## Plan y casos

[`docs/`](docs) guarda el plan de pruebas y el libro de casos v1.4, con los resultados. Las capturas no se versionan: el
libro registra su nombre y su corrida. Al ser archivos binarios, git no puede combinar cambios: los edita QA.

Para que «Abrir» funcione en la hoja «Evidencias», copiar cada corrida (o descomprimir sus zips) en
`qa/evidencias/<corrida>/`. Si las evidencias están en otra carpeta, cambiar la celda **C4** de esa hoja; las filas no se
tocan.

## Variables

[`.env.example`](.env.example) las lista con valores de ejemplo. Las pruebas **no leen ese archivo**: se definen en la
terminal o en los secretos del pipeline.

| Variable | Para qué | Si no se define |
| --- | --- | --- |
| `BASE_URL` | Entorno a probar | Frontend local simulado |
| `CF_ACCESS_CLIENT_ID`, `CF_ACCESS_CLIENT_SECRET` | Entrar a QA (secretos) | Sin credenciales |
| `DESPLIEGUE` | Commit probado; queda en el índice de evidencias | `sin indicar` |
| `MAX_SESIONES` | Tope de sesiones por corrida contra QA | 6; 18 con `SESIONES_EXTRA` |
| `SESIONES_EXTRA` | `1` activa las variantes que abren más sesiones | Desactivado |
| `ESPERA_GENERACION_MS` | Espera máxima a que el backend genere | 180000 contra QA |
| `RUTA_CUADERNO` | Cuaderno a probar | `/cuaderno/sub_01` |
| `OTRO_TEMA` | Segundo tema con recorrido, cuando exista | Solo Variables |
| `RUTA_CUADERNO_SIN_TEMAS`, `RUTA_CUADERNO_UN_TEMA` | Datos de CP25 y CP26 | Se omiten contra QA |
| `PROBAR_ERRORES` | `1` activa CP12 | Se omite |
| `CONSIGNA_FINAL` | Frase final de la pregunta larga (CP15) | Se omite |

## Reportes

| Salida | Contenido |
| --- | --- |
| `informe/` | Reporte HTML (`npm run informe`) |
| `resultados/junit.xml` | Resultados para el pipeline |
| `resultados/` | Capturas de los fallos |
| `evidencias/<corrida>/` | Capturas, textos y datos por caso, con `indice.csv` e `indice.json` |

Publicar los cuatro como artefactos del commit probado, también cuando la corrida falla. Ninguno se versiona.

`npm run respaldo` comprime las evidencias de la última corrida por tarea. Usa PowerShell: **solo funciona en Windows** y
no hace falta en el pipeline.

## Archivos

| Archivo | Qué tiene |
| --- | --- |
| `tests/recorrido.spec.ts` | Recorrido principal, con sesiones compartidas |
| `tests/sesiones-extra.spec.ts` | Cambios de tema y de catálogo |
| `tests/pendientes.spec.ts` | Casos que esperan datos o condiciones |
| `tests/apoyo.ts` | Selectores, pasos comunes, acceso a QA y control de sesiones |
| `reporte-evidencias.ts` | Índice de evidencias |
| `playwright.config.ts` | Configuración de simulación, integración y QA |

Los datos simulados son los del frontend (`apps/frontend/lib/api/mock.ts`).

## Cómo se comparten las sesiones

| Sesión | Casos | Navegador |
| --- | --- | --- |
| S1 | CP03, CP04, CP05, CP06, CP23 (recargar) | propio |
| S2 | CP04, CP14, CP20, CP18 (C), CP23 (atrás y adelante) | propio |
| S3 | CP04 y, ya capturada, CP28 | propio |
| S4 | CP04 y, ya capturada, CP19, CP22, CP18 (D) | propio hasta la captura |
| S6 | CP02, CP13, CP22, CP18 (B) | otra pestaña del de S4 |
| S5 | CP21 (todo con teclado) y, en la misma sesión, CP31 (cierre) | propio |

Dentro de una sesión, si un caso falla se omiten los que siguen.
