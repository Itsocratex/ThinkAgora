/**
 * Pasos compartidos por los borradores. Caja negra: solo se usa lo que la pantalla muestra
 * (roles, nombres y estados accesibles).
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { expect, test as base, type Browser, type BrowserContext, type Locator, type Page, type TestInfo } from '@playwright/test';

export const RUTA = process.env.RUTA_CUADERNO ?? '/cuaderno/sub_01';
// El backend real tarda más que los datos simulados en preparar la sesión.
export const ESPERA_GENERACION = Number(process.env.ESPERA_GENERACION_MS ?? (process.env.BASE_URL ? 180_000 : 30_000));
export const LETRAS = ['A', 'B', 'C', 'D'];

// ---------- Acceso a QA ----------
// QA está detrás de Cloudflare Access. Las credenciales llegan por variables de entorno, nunca por archivo.
const ACCESO_ID = process.env.CF_ACCESS_CLIENT_ID;
const ACCESO_SECRETO = process.env.CF_ACCESS_CLIENT_SECRET;
export const CON_ACCESO = Boolean(process.env.BASE_URL && ACCESO_ID && ACCESO_SECRETO);

/** Añade las credenciales solo a las peticiones dirigidas al host de BASE_URL. */
export async function darAcceso(contexto: BrowserContext) {
  if (!CON_ACCESO) return;
  const host = new URL(process.env.BASE_URL!).origin;
  await contexto.route(
    (url) => url.origin === host,
    (ruta) => {
      const request = ruta.request();
      if (process.env.MODO_CI === 'qa' && request.method() === 'POST' &&
          new URL(request.url()).pathname === '/api/sessions') {
        // El contador persiste aunque Playwright sustituya el worker.
        const file = carpetaEvidencias() + '/solicitudes.txt';
        appendFileSync(file, 'POST\n');
        if (readFileSync(file, 'utf8').trim().split('\n').length > 6) return ruta.abort();
      }
      return ruta.continue({
        headers: { ...request.headers(), 'CF-Access-Client-Id': ACCESO_ID!, 'CF-Access-Client-Secret': ACCESO_SECRETO! },
      });
    },
  );
}

/** `test` de Playwright con el acceso puesto. Los contextos creados a mano llaman a darAcceso. */
export const test = base.extend({
  context: async ({ context }, use) => {
    await darAcceso(context);
    await use(context);
  },
});

// ---------- Gasto ----------
// Cada sesión nueva consume la API del tutor. Con datos simulados no hay gasto.
export const SESIONES_EXTRA = !process.env.BASE_URL || process.env.SESIONES_EXTRA === '1';
const MAX_SESIONES = Number(
  process.env.MAX_SESIONES ?? (!process.env.BASE_URL ? Infinity : SESIONES_EXTRA ? 18 : 6),
);

/** Anota la sesión que se va a abrir y la impide si se llegó al máximo de la corrida. */
export function contarSesion(motivo: string) {
  const archivo = `${carpetaEvidencias()}/sesiones.txt`;
  const abiertas = existsSync(archivo) ? readFileSync(archivo, 'utf8').split('\n').filter(Boolean).length : 0;
  if (abiertas >= MAX_SESIONES) {
    throw new Error(`Se alcanzó el máximo de ${MAX_SESIONES} sesiones (MAX_SESIONES). No se abre otra.`);
  }
  appendFileSync(archivo, `${motivo}\n`, 'utf8');
}

// ---------- Selector ----------
export const listaTemas = (page: Page) => page.getByRole('list', { name: /^Temas de/ });
export const tarjetas = (page: Page) => listaTemas(page).getByRole('button');
export const tarjeta = (page: Page, tema: string) => listaTemas(page).getByRole('button', { name: new RegExp(`^${tema}`) });
export const marcadas = (page: Page) => listaTemas(page).getByRole('button', { pressed: true });
export const barra = (page: Page) => page.getByRole('navigation', { name: 'Navegación principal' });
export const temaEnBarra = (page: Page, tema: string) => barra(page).getByRole('link', { name: tema, exact: true });
export const migas = (page: Page) => page.getByRole('navigation', { name: 'Migas de pan' });
export const continuar = (page: Page) => page.getByRole('button', { name: 'Continuar', exact: true });

// ---------- Preparación y escenario ----------
export const cambiarTema = (page: Page) => page.getByRole('button', { name: 'Cambiar tema' });
export const comenzarSesion = (page: Page) => page.getByRole('button', { name: 'Comenzar sesión' });
export const sesionLista = (page: Page) => page.getByRole('heading', { name: 'Tu sesión está lista' });
export const comenzarReflexion = (page: Page) => page.getByRole('button', { name: 'Comenzar reflexión' });
export const tituloEscenario = (page: Page) => page.getByRole('main').getByRole('heading', { name: /^Escenario:/ });
export const narracion = (page: Page) => page.getByRole('main').getByRole('article').getByRole('paragraph');

// ---------- Pregunta ----------
export const etapas = (page: Page) => page.getByRole('navigation', { name: 'Etapas de la sesión' });
export const etapaActual = (page: Page) => etapas(page).locator('[aria-current="step"]');
export const posicion = (page: Page) => page.getByText(/Pregunta \d+ de \d+/);
export const consigna = (page: Page) => page.getByRole('main').getByRole('article').getByRole('heading', { level: 2 });
const respuestas = (page: Page) => page.getByRole('region', { name: 'Elige tu respuesta' });
export const opciones = (page: Page) => respuestas(page).getByRole('button', { name: /^[A-D]\s/ });
export const opcion = (page: Page, letra: string) => respuestas(page).getByRole('button', { name: new RegExp(`^${letra} `) });
export const marcada = (page: Page) => opciones(page).and(page.getByRole('button', { pressed: true }));
export const responder = (page: Page) => page.getByRole('button', { name: 'Responder', exact: true });
export const anterior = (page: Page) => page.getByRole('button', { name: 'Anterior', exact: true });
export const siguiente = (page: Page) => page.getByRole('button', { name: 'Siguiente', exact: true });
export const textoDe = async (page: Page, letra: string) =>
  (await opcion(page, letra).innerText()).trim().slice(1).trim().split('\n')[0];
export const idSesion = (page: Page) => page.url().split('/sesion/')[1];

// ---------- Evidencia ----------
export function carpetaEvidencias(sub = '') {
  const carpeta = `evidencias/${process.env.CORRIDA}${sub ? `/${sub}` : ''}`;
  mkdirSync(carpeta, { recursive: true });
  return carpeta;
}

/** Captura con el nombre del caso delante. */
export async function captura(page: Page, info: TestInfo, nombre: string) {
  const archivo = `${carpetaEvidencias()}/${info.title.split(' ')[0]}-${nombre}.png`;
  await info.attach(nombre, { body: await page.screenshot({ path: archivo, animations: 'disabled' }), contentType: 'image/png' });
}

export async function guardarTexto(info: TestInfo, nombre: string, contenido: string) {
  const archivo = `${carpetaEvidencias()}/${info.title.split(' ')[0]}-${nombre}.txt`;
  writeFileSync(archivo, `${contenido}\n`, 'utf8');
  await info.attach(nombre, { path: archivo, contentType: 'text/plain' });
}

/** Lo que la prueba no puede decidir sola queda anotado en el informe. */
export const revisar = (info: TestInfo, detalle: string) =>
  info.annotations.push({ type: 'Revisión de QA', description: detalle });

// ---------- Recorrido ----------
export async function abrirSelector(page: Page, ruta = RUTA) {
  await page.goto(ruta);
  await page.waitForLoadState('networkidle');
  await expect(continuar(page)).toBeVisible();
}

/** Activa una tarjeta, retira el puntero y comprueba que es la única marcada. */
export async function elegir(page: Page, tema: string) {
  await tarjeta(page, tema).click();
  await page.mouse.move(0, 0);
  await expect(tarjeta(page, tema), `La tarjeta ${tema} debe quedar marcada`).toHaveAttribute('aria-pressed', 'true');
  await expect(marcadas(page), 'Solo puede haber un tema marcado').toHaveCount(1);
  await expect(continuar(page)).toBeEnabled();
}

/** Pulsa «Continuar»: es lo que abre una sesión nueva. */
export async function iniciarSesion(page: Page, motivo: string) {
  contarSesion(motivo);
  await continuar(page).click();
}

export async function esperarPresentacion(page: Page, tema: string) {
  await expect(cambiarTema(page), 'No aparece la pantalla de preparación (#69)').toBeVisible();
  await expect(sesionLista(page)).toBeVisible({ timeout: ESPERA_GENERACION });
  await expect(comenzarSesion(page)).toBeVisible();
  await expect(migas(page), `La presentación debe identificar ${tema}`).toContainText(tema);
}

export async function abrirEscenario(page: Page) {
  await comenzarSesion(page).click();
  await expect(comenzarReflexion(page)).toBeVisible({ timeout: ESPERA_GENERACION });
  await expect(comenzarSesion(page)).toHaveCount(0);
}

export async function abrirPregunta(page: Page) {
  await comenzarReflexion(page).click();
  await expect(responder(page)).toBeVisible({ timeout: ESPERA_GENERACION });
  // Las pantallas se cruzan con un difuminado: esperar a que salga la anterior.
  await expect(comenzarReflexion(page)).toHaveCount(0);
}

export async function leerEscenario(page: Page) {
  return {
    titulo: (await tituloEscenario(page).innerText()).trim(),
    texto: (await narracion(page).allInnerTexts()).join('\n').trim(),
  };
}

// ---------- Envío ----------
export async function soloMarcada(page: Page, letra: string) {
  await expect(opcion(page, letra)).toHaveAttribute('aria-pressed', 'true');
  await expect(marcada(page), 'Solo puede haber una alternativa marcada').toHaveCount(1);
  await expect(responder(page)).toBeEnabled();
}

/** La pantalla identifica la opción enviada, bloquea las cuatro y no avanza sola. */
export async function comprobarEnviada(page: Page, letra: string, texto: string) {
  await expect(opcion(page, letra)).toHaveAccessibleName(/\(tu respuesta, (correcta|incorrecta)\)$/, {
    timeout: ESPERA_GENERACION,
  });
  await expect(opcion(page, letra)).toHaveAttribute('aria-pressed', 'true');
  await expect(opcion(page, letra)).toContainText(texto);
  await expect(marcada(page)).toHaveCount(1);
  for (const l of LETRAS) await expect(opcion(page, l), `La opción ${l} debe quedar bloqueada`).toBeDisabled();
  await expect(respuestas(page).getByRole('status')).toHaveText(/\S/);
  await expect(posicion(page)).toContainText('Pregunta 1 de');
  await expect(siguiente(page)).toBeVisible();
}

/** Lleva el foco con el teclado hasta el control indicado. */
export async function tabHasta(page: Page, destino: Locator, nombre: string, atras = false) {
  await expect(destino).toBeVisible();
  for (let i = 0; i < 60; i++) {
    if (await destino.evaluate((n) => n === document.activeElement)) return;
    await page.keyboard.press(atras ? 'Shift+Tab' : 'Tab');
  }
  throw new Error(`El foco del teclado no llega a ${nombre}`);
}

/**
 * Con el front local, la primera visita a una ruta compila la página y puede consumir la espera
 * de preparación. Se abre una sesión de calentamiento, fuera de los casos.
 */
export async function calentar(browser: Browser, baseURL?: string) {
  if (process.env.BASE_URL) return;
  const page = await browser.newPage({ baseURL });
  await abrirSelector(page);
  await elegir(page, 'Variables');
  await continuar(page).click();
  await page.waitForURL(/\/sesion\//, { timeout: 60_000 });
  await page.waitForLoadState('networkidle');
  await page.close();
}
