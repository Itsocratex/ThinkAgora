/**
 * Recorrido principal de las tareas #88, #89, #91 y #93, con sesiones compartidas.
 *
 * Contra QA abre como máximo 6 sesiones. Cada grupo «Sesión» usa una sola: los casos van en el orden
 * en que se avanza por las pantallas, y si uno falla se omiten los que siguen en ese grupo.
 * S1 a S4, las del juez, se capturan cada una en un navegador limpio.
 * La etiqueta de cada caso (@88, @89, @91, @93) indica su tarea de Azure.
 * Casos y resultados esperados: guion v1.4 (tablas D1 a D6).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { expect, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import {
  abrirEscenario, abrirPregunta, abrirSelector, anterior, barra, calentar, cambiarTema, captura, carpetaEvidencias,
  comenzarReflexion, comenzarSesion, comprobarEnviada, consigna, contarSesion, continuar, elegir, esperarPresentacion,
  etapaActual, ESPERA_GENERACION, etapas, guardarTexto, idSesion, iniciarSesion, leerEscenario, LETRAS, marcada, marcadas, migas,
  narracion, opcion, opciones, posicion, responder, revisar, siguiente, soloMarcada, tabHasta, tarjeta,
  temaEnBarra, textoDe, tituloEscenario, CON_ACCESO, darAcceso, test,
} from './apoyo';

test.beforeAll(async ({ browser }, info) => calentar(browser, info.project.use.baseURL));

/** Una sesión que comparten varios casos: solo se abre cuando el primero la necesita. */
class Sesion {
  etapa: 'nueva' | 'presentacion' | 'escenario' | 'pregunta' = 'nueva';
  escenario?: { titulo: string; texto: string };
  constructor(
    readonly nombre: string,
    public page: Page,
  ) {}

  async presentacion() {
    if (this.etapa !== 'nueva') return;
    await abrirSelector(this.page);
    await elegir(this.page, 'Variables');
    await iniciarSesion(this.page, this.nombre);
    await esperarPresentacion(this.page, 'Variables');
    this.etapa = 'presentacion';
  }

  async enEscenario() {
    await this.presentacion();
    if (this.etapa !== 'presentacion') return;
    await abrirEscenario(this.page);
    this.escenario = await leerEscenario(this.page);
    this.etapa = 'escenario';
  }

  async pregunta() {
    await this.enEscenario();
    if (this.etapa !== 'escenario') return;
    // Evidencia del juez: el escenario se captura antes de salir de su pantalla.
    await this.page.screenshot({ path: `${carpetaEvidencias()}/CP04-${this.nombre}-escenario.png`, animations: 'disabled' });
    await abrirPregunta(this.page);
    await expect(opciones(this.page)).toHaveCount(4);
    this.etapa = 'pregunta';
  }
}

/** Prepara el contexto de un grupo y guarda su traza al terminar. */
function contextoCompartido(nombre: string) {
  const grupo = {} as { contexto: BrowserContext; page: Page };
  test.beforeAll(async ({ browser }, info) => {
    const { baseURL, viewport } = info.project.use;
    grupo.contexto = await browser.newContext({ baseURL, viewport });
    await darAcceso(grupo.contexto);
    // Las trazas guardan las cabeceras de cada petición: con credenciales de QA no se graban.
    if (!CON_ACCESO) await grupo.contexto.tracing.start({ screenshots: true, snapshots: true });
    grupo.page = await grupo.contexto.newPage();
  });
  test.afterAll(async () => {
    if (!CON_ACCESO) await grupo.contexto?.tracing.stop({ path: `${carpetaEvidencias()}/traza-${nombre}.zip` });
    await grupo.contexto?.close();
  });
  return grupo;
}

// ---------- Capturas para el juez ----------
const SESIONES = ['S1', 'S2', 'S3', 'S4'] as const;
const PARES = [['S1', 'S2'], ['S3', 'S4']] as const;

type Captura = {
  sesion: string;
  procedencia: Record<'idSesion' | 'url' | 'tema' | 'fecha' | 'navegador' | 'despliegue' | 'fuente' | 'escenario' | 'origen', string>;
  /** Solo lo que ve el estudiante antes de responder: es lo único que recibe el juez. */
  visible: {
    escenario: { titulo: string; texto: string };
    fase: string;
    posicion: string;
    consigna: string;
    opciones: { letra: string; texto: string }[];
  };
};

const rutaDe = (sesion: string) => `${carpetaEvidencias('91')}/${sesion}.json`;

async function capturarParaJuez(sesion: Sesion, info: TestInfo) {
  await sesion.pregunta();
  const { page } = sesion;
  await expect(migas(page)).toContainText('Fundamentos');
  await expect(etapaActual(page)).toContainText('Fundamentos');
  await expect(posicion(page)).toContainText('Pregunta 1 de');
  await expect(consigna(page)).toHaveText(/\S/);
  await expect(responder(page), 'La captura se toma antes de responder').toBeDisabled();
  await expect(siguiente(page)).toHaveCount(0);
  await captura(page, info, `${sesion.nombre}-pregunta`);

  const textos = (await opciones(page).allInnerTexts()).map((t) => t.trim());
  const datos: Captura = {
    sesion: sesion.nombre,
    procedencia: {
      idSesion: idSesion(page),
      url: page.url(),
      tema: 'Variables',
      fecha: new Date().toISOString(),
      navegador: `${info.project.name || 'chromium'} ${page.context().browser()!.version()}`,
      despliegue: process.env.DESPLIEGUE ?? 'sin indicar',
      fuente: process.env.VERSION_FUENTE ?? 'sin confirmar',
      escenario: process.env.VERSION_ESCENARIO ?? 'sin confirmar',
      origen: process.env.BASE_URL ?? 'datos simulados',
    },
    visible: {
      escenario: sesion.escenario!,
      fase: (await etapaActual(page).innerText()).replace(/^\d+\s*/, '').trim(),
      posicion: (await posicion(page).innerText()).match(/Pregunta \d+ de \d+/)![0],
      consigna: (await consigna(page).innerText()).trim(),
      opciones: textos.map((t) => ({ letra: t[0], texto: t.slice(1).trim() })),
    },
  };
  expect(datos.visible.opciones.map((o) => o.letra)).toEqual(LETRAS);
  for (const o of datos.visible.opciones) expect(o.texto, `La alternativa ${o.letra} está vacía`).not.toBe('');
  writeFileSync(rutaDe(sesion.nombre), JSON.stringify(datos, null, 2), 'utf8');
  revisar(info, 'Anotar qué elemento del escenario retoma la pregunta.');
}

/** Envía una letra en una pregunta sin responder y comprueba lo que queda en pantalla. */
async function enviar(page: Page, letra: string) {
  const texto = await textoDe(page, letra);
  await opcion(page, letra).click();
  await responder(page).click();
  await comprobarEnviada(page, letra, texto);
  return texto;
}

/** Exploratorios: anota la pantalla en la que se queda, sin suponer cuál es. */
async function registrar(page: Page, info: TestInfo, nombre: string) {
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(6_000);
  await guardarTexto(info, nombre, `${page.url()}\n\n${await page.getByRole('main').innerText()}`);
  await captura(page, info, nombre);
  if (!process.env.BASE_URL) revisar(info, 'Con datos simulados la sesión vive en el navegador: registrar en QA.');
}

// ---------- Sin gasto: el selector no abre sesiones ----------
test.describe('Selector', () => {
  test('CP01 · D1-R2, D1-R3 · CA-02.1 · Elegir Variables desde el selector', { tag: '@88' }, async ({ page }, info) => {
    await test.step('Paso 1: sin selección, «Continuar» deshabilitado', async () => {
      await abrirSelector(page);
      await expect(marcadas(page)).toHaveCount(0);
      await expect(barra(page).locator('[aria-current]')).toHaveCount(0);
      await expect(continuar(page)).toBeDisabled();
      await captura(page, info, 'p1-sin-seleccion');
    });
    await test.step('Paso 2: elegir Variables', async () => {
      await elegir(page, 'Variables');
      await captura(page, info, 'p2-variables-elegida');
    });
  });

  test('CP08 · D1-R3 · CA-02.1 · Selección en la tarjeta y la barra lateral (paso 1)', { tag: '@88' }, async ({ page }, info) => {
    await abrirSelector(page);
    await elegir(page, 'Variables');
    await expect(temaEnBarra(page, 'Variables'), 'La barra debe identificar el mismo tema').toHaveAttribute('aria-current', 'page');
    await captura(page, info, 'p1-tarjeta-y-barra');
  });
});

// ---------- S1: escenario, captura y envío de A ----------
test.describe('Sesión S1', () => {
  test.describe.configure({ mode: 'serial' });
  const grupo = contextoCompartido('S1');
  let s1: Sesion;
  test.beforeAll(() => {
    s1 = new Sesion('S1', grupo.page);
  });

  test('CP03 · D3-R2, D4-R1 · CA-03.1 · Situar Variables en un escenario cotidiano', { tag: '@89' }, async ({}, info) => {
    await s1.enEscenario();
    const { page } = s1;
    await test.step('Paso 1: leer el escenario', async () => {
      await expect(tituloEscenario(page)).toBeVisible();
      await expect(narracion(page).first()).toHaveText(/\S/);
      await expect(migas(page)).toContainText('Variables');
      await expect(opciones(page), 'No debe haber alternativas antes de iniciar la reflexión').toHaveCount(0);
      await expect(responder(page)).toHaveCount(0);
      await captura(page, info, 'p1-escenario');
      revisar(info, 'Confirmar que el texto muestra qué dato se registra y en qué circunstancia cambia.');
    });
    await test.step('Paso 2: localizar «Comenzar reflexión» y guardar el texto', async () => {
      await expect(comenzarReflexion(page)).toBeEnabled();
      await guardarTexto(info, 'p2-texto', `${s1.escenario!.titulo}\n\n${s1.escenario!.texto}`);
    });
  });

  test('CP04 · S1 · D4-R2 · CA-04.1 · Capturar la primera pregunta', { tag: '@91' }, async ({}, info) => {
    await capturarParaJuez(s1, info);
  });

  test('CP05 · D5-R1 · CA-05.1 · Revisar pertinencia y unicidad de las opciones', { tag: '@93' }, async ({}, info) => {
    await s1.pregunta();
    const { page } = s1;
    const textos: string[] = [];
    for (const l of LETRAS) textos.push(await textoDe(page, l));
    expect(textos.every((t) => t !== ''), 'Ninguna alternativa vacía').toBe(true);
    expect(new Set(textos).size, 'Las alternativas deben distinguirse entre sí').toBe(4);
    await captura(page, info, 'p1-pregunta');
    const hoja = [
      `${s1.escenario!.titulo}\n${s1.escenario!.texto}`,
      `Consigna: ${(await consigna(page).innerText()).trim()}`,
      ...textos.map((t, i) => `${LETRAS[i]}. ${t}\n   Justificación de QA:`),
    ].join('\n\n');
    await guardarTexto(info, 'p2-justificaciones', hoja);
    revisar(info, 'Justificar cada alternativa: solo una debe sostenerse. Si no se puede decidir, «Pendiente de revisión».');
  });

  test('CP06 · D6-R1 a D6-R4 · CA-05.2 · Cambiar de B a A y enviar', { tag: '@93' }, async ({}, info) => {
    await s1.pregunta();
    const { page } = s1;
    await test.step('Paso 1: sin elección y con B', async () => {
      await expect(responder(page)).toBeDisabled();
      await opcion(page, 'B').click();
      await soloMarcada(page, 'B');
      await captura(page, info, 'p1-b-elegida');
    });
    await test.step('Paso 2: cambiar a A', async () => {
      await opcion(page, 'A').click();
      await soloMarcada(page, 'A');
      await captura(page, info, 'p2-a-elegida');
    });
    await test.step('Paso 3: responder', async () => {
      await enviar(page, 'A');
      await captura(page, info, 'p3-enviada');
    });
  });

  test('CP23 · Exploratorio · CA-05.2 · Recargar después de responder (paso 1)', { tag: '@93' }, async ({}, info) => {
    await s1.pregunta();
    const { page } = s1;
    if ((await siguiente(page).count()) === 0) await enviar(page, 'A');
    await page.reload();
    await registrar(page, info, 'p1-tras-recargar');
  });
});

// ---------- S2: doble clic al enviar ----------
test.describe('Sesión S2', () => {
  test.describe.configure({ mode: 'serial' });
  const grupo = contextoCompartido('S2');
  let s2: Sesion;
  test.beforeAll(() => {
    s2 = new Sesion('S2', grupo.page);
  });

  test('CP04 · S2 · D4-R2 · CA-04.1 · Capturar la primera pregunta', { tag: '@91' }, async ({}, info) => {
    await capturarParaJuez(s2, info);
  });

  test('CP14 · D4-R2 · CA-04.1 · Intentar saltar de fase sin contestar', { tag: '@91' }, async ({}, info) => {
    await s2.pregunta();
    const { page } = s2;
    const inicial = await consigna(page).innerText();
    await captura(page, info, 'p1-antes');
    for (const fase of ['Comprobación', 'Resumen']) await etapas(page).getByText(fase).click();
    await expect(anterior(page)).toBeDisabled();
    await expect(etapaActual(page)).toContainText('Fundamentos');
    await expect(posicion(page)).toContainText('Pregunta 1 de');
    await expect(consigna(page)).toHaveText(inicial);
    await expect(marcada(page)).toHaveCount(0);
    await expect(responder(page)).toBeDisabled();
    await captura(page, info, 'p1-despues');
  });

  test('CP20 · D6-R4 · CA-05.2 · Doble activación al enviar', { tag: '@93' }, async ({}, info) => {
    await s2.pregunta();
    const { page } = s2;
    const texto = await textoDe(page, 'C');
    await opcion(page, 'C').click();
    await test.step('Paso 1: doble clic sobre «Responder»', async () => {
      await responder(page).dblclick();
      await comprobarEnviada(page, 'C', texto);
      // Espera fija a propósito: da tiempo a un avance tardío causado por el segundo clic.
      await page.waitForTimeout(2_000);
      await comprobarEnviada(page, 'C', texto);
      await captura(page, info, 'p1-tras-doble-clic');
    });
    await test.step('Paso 2: intentar cambiar sin avanzar', async () => {
      await opcion(page, 'B').click({ force: true });
      await comprobarEnviada(page, 'C', texto);
      await captura(page, info, 'p2-sin-cambios');
    });
  });

  test('CP18 · D6-R4 · CA-05.2 · Enviar C (paso 2)', { tag: '@93' }, async ({}, info) => {
    await s2.pregunta();
    const { page } = s2;
    if ((await siguiente(page).count()) === 0) await enviar(page, 'C');
    await comprobarEnviada(page, 'C', await textoDe(page, 'C'));
    await captura(page, info, 'p2-enviada-C');
  });

  test('CP23 · Exploratorio · CA-05.2 · Atrás y Adelante después de responder (paso 2)', { tag: '@93' }, async ({}, info) => {
    await s2.pregunta();
    const { page } = s2;
    if ((await siguiente(page).count()) === 0) await enviar(page, 'C');
    await page.goBack();
    await registrar(page, info, 'p2-atras');
    await page.goForward();
    await registrar(page, info, 'p2-adelante');
    const editable = (await opciones(page).count()) === 4 && (await opcion(page, 'B').isEnabled());
    info.annotations.push({
      type: 'Registrado',
      description: `¿La pregunta se puede volver a editar tras Atrás y Adelante? ${editable ? 'Sí' : 'No'}.`,
    });
  });
});

// ---------- S3: captura y, después, el corte de red ----------
test.describe('Sesión S3', () => {
  test.describe.configure({ mode: 'serial' });
  const grupo = contextoCompartido('S3');
  let s3: Sesion;
  test.beforeAll(() => {
    s3 = new Sesion('S3', grupo.page);
  });

  test('CP04 · S3 · D4-R2 · CA-04.1 · Capturar la primera pregunta', { tag: '@91' }, async ({}, info) => {
    await capturarParaJuez(s3, info);
  });

  test('CP28 · D6-R5 · CA-05.2 · Perder la conexión al enviar', { tag: '@93' }, async ({}, info) => {
    test.skip(!process.env.BASE_URL, 'Requiere backend real: con datos simulados el envío no usa la red');
    await s3.pregunta();
    const { page } = s3;
    await opcion(page, 'D').click();
    const texto = await textoDe(page, 'D');
    const enviada = async () => (await opcion(page, 'D').getByText('tu respuesta').count()) > 0;
    await test.step('Paso 1: enviar D sin conexión y restaurarla', async () => {
      await grupo.contexto.setOffline(true);
      await responder(page).click();
      await page.waitForTimeout(5_000);
      await captura(page, info, 'p1-sin-conexion');
      await grupo.contexto.setOffline(false);
      await page.waitForTimeout(5_000);
      await captura(page, info, 'p1-conexion-restaurada');
    });
    await test.step('Paso 2: confirmado, o fallo comunicado y reintento', async () => {
      // La pantalla de error reemplaza la pregunta. comprobarEnviada verifica la posición tras recuperar el envío.
      if (await enviada()) return comprobarEnviada(page, 'D', texto);
      await expect(page.getByRole('main').getByRole('alert'), 'El envío fallido debe comunicarse').toBeVisible();
      const reintentar = page.getByRole('button', { name: 'Reintentar' });
      await expect(reintentar).toBeVisible();
      await captura(page, info, 'p2-aviso-de-fallo');
      await reintentar.click();
      await comprobarEnviada(page, 'D', texto);
      await captura(page, info, 'p2-reintento');
    });
  });
});

// ---------- S4 y S6 ----------
// S4 se captura sola en su navegador. Después se abre S6, que no es del juez, en otra pestaña.
test.describe('Sesiones S4 y S6', () => {
  test.describe.configure({ mode: 'serial' });
  const grupo = contextoCompartido('S4-S6');
  let s4: Sesion;
  let s6: Sesion;
  const enviadas: Record<string, string> = {};
  test.beforeAll(() => {
    s4 = new Sesion('S4', grupo.page);
  });
  /** La pestaña de S6 se crea cuando la pide el primer caso, ya capturada S4. */
  const pestanaS6 = async () => (s6 ??= new Sesion('S6', await grupo.contexto.newPage()));

  test('CP04 · S4 · D4-R2 · CA-04.1 · Capturar la primera pregunta', { tag: '@91' }, async ({}, info) => {
    await s4.page.bringToFront();
    await capturarParaJuez(s4, info);
  });

  test('CP19 · D6-R2, D6-R3 · CA-05.2 · Volver a elegir tras varios cambios (paso 1)', { tag: '@93' }, async ({}, info) => {
    await s4.page.bringToFront();
    await s4.pregunta();
    const { page } = s4;
    const marcas: string[] = [];
    for (const letra of ['D', 'B', 'D', 'D']) {
      await opcion(page, letra).click();
      const n = await marcada(page).count();
      expect(n, 'Como máximo una alternativa marcada').toBeLessThanOrEqual(1);
      if (n === 0) await expect(responder(page)).toBeDisabled();
      marcas.push(`${letra}: ${n} marcada`);
    }
    await guardarTexto(info, 'p1-secuencia', marcas.join('\n'));
  });

  test('CP02 · D2-R2, D3-R1 · CA-02.2 · Cambiar de tema antes de continuar', { tag: '@88' }, async ({}, info) => {
    const { page } = await pestanaS6();
    await test.step('Paso 1: elegir Condicionales', async () => {
      await abrirSelector(page);
      await elegir(page, 'Condicionales');
      await captura(page, info, 'p1-condicionales');
    });
    await test.step('Paso 2: cambiar a Variables, continuar y observar la preparación', async () => {
      await elegir(page, 'Variables');
      await captura(page, info, 'p2-seleccion-final');
      contarSesion(s6.nombre);
      // Doble clic a propósito: la misma sesión sirve para CP13.
      await continuar(page).dblclick();
      await expect(cambiarTema(page), 'No aparece la pantalla de preparación (#69)').toBeVisible();
      await expect(comenzarSesion(page), 'Mientras se prepara no debe ofrecerse «Comenzar sesión»').toHaveCount(0);
      await expect(page.getByRole('contentinfo').getByRole('button')).toHaveText([/Cambiar tema/]);
      await captura(page, info, 'p2-preparando');
      await esperarPresentacion(page, 'Variables');
      s6.etapa = 'presentacion';
      await captura(page, info, 'p2-sesion-lista');
    });
  });

  test('CP13 · D2-R1 · CA-02.2 · Activar dos veces el inicio de una sesión', { tag: '@88' }, async ({}, info) => {
    test.skip(!s6 || s6.etapa === 'nueva', 'El doble clic se hace en CP02: ejecutar juntos');
    const { page } = s6;
    const sesion = page.url();
    await captura(page, info, 'p1-destino');
    await page.goBack();
    await expect(continuar(page), '«Atrás» debe volver al selector, no a otra sesión').toBeVisible();
    await expect(page).not.toHaveURL(/\/sesion\//);
    await captura(page, info, 'p1-atras');
    await page.goForward();
    await expect(page).toHaveURL(sesion);
    await expect(comenzarSesion(page)).toBeVisible({ timeout: ESPERA_GENERACION });
    revisar(info, 'La barra muestra una sola sesión por tema: pedir a backend cuántas sesiones se crearon.');
  });

  test('CP22 · D6-R3, D6-R4 · CA-05.2 · Mantener separadas dos sesiones abiertas', { tag: '@93' }, async ({}, info) => {
    await pestanaS6();
    await s6.page.bringToFront();
    await s6.pregunta();
    await s4.page.bringToFront();
    await s4.pregunta();
    expect(idSesion(s6.page), 'Las dos pestañas deben ser sesiones distintas').not.toBe(idSesion(s4.page));
    enviadas.B = await textoDe(s6.page, 'B');
    enviadas.D = await textoDe(s4.page, 'D');
    await test.step('Paso 1: B en la primera, D en la segunda y enviar la primera', async () => {
      await s6.page.bringToFront();
      await opcion(s6.page, 'B').click();
      if ((await marcada(s4.page).count()) === 0) await opcion(s4.page, 'D').click();
      await responder(s6.page).click();
      await comprobarEnviada(s6.page, 'B', enviadas.B);
      await soloMarcada(s4.page, 'D');
      await expect(siguiente(s4.page), 'La segunda sigue pendiente de envío').toHaveCount(0);
      await captura(s6.page, info, 'p1-primera-enviada');
      await captura(s4.page, info, 'p1-segunda-pendiente');
    });
    await test.step('Paso 2: enviar la segunda y volver a la primera', async () => {
      await s4.page.bringToFront();
      await responder(s4.page).click();
      await comprobarEnviada(s4.page, 'D', enviadas.D);
      await captura(s4.page, info, 'p2-segunda-enviada');
      await s6.page.bringToFront();
      await comprobarEnviada(s6.page, 'B', enviadas.B);
      await captura(s6.page, info, 'p2-primera-conservada');
      await guardarTexto(info, 'p2-sesiones', `${idSesion(s6.page)}: B. ${enviadas.B}\n${idSesion(s4.page)}: D. ${enviadas.D}`);
    });
  });

  test('CP18 · D6-R4 · CA-05.2 · Enviar B y D (pasos 1 y 3)', { tag: '@93' }, async ({}, info) => {
    test.skip(!enviadas.B, 'Usa los envíos de CP22: ejecutar juntos');
    await comprobarEnviada(s6.page, 'B', enviadas.B);
    await captura(s6.page, info, 'p1-enviada-B');
    await comprobarEnviada(s4.page, 'D', enviadas.D);
    await captura(s4.page, info, 'p3-enviada-D');
  });

  test('CP19 · D6-R2, D6-R3 · CA-05.2 · Intentar cambiar después de enviar D (paso 2)', { tag: '@93' }, async ({}, info) => {
    test.skip(!enviadas.D, 'Usa el envío de CP22: ejecutar juntos');
    await s4.page.bringToFront();
    await opcion(s4.page, 'B').click({ force: true });
    await comprobarEnviada(s4.page, 'D', enviadas.D);
    await captura(s4.page, info, 'p2-d-enviada');
  });
});

// ---------- S5: todo con teclado ----------
test.describe('Sesión S5', () => {
  const grupo = contextoCompartido('S5');

  test('CP21 · D1-R3, D6-R4 · CA-02.1 y CA-05.2 · Completar el recorrido con teclado', { tag: '@93' }, async ({}, info) => {
    const { page } = grupo;
    await test.step('Paso 1: llegar a la pregunta solo con el teclado', async () => {
      await abrirSelector(page);
      await tabHasta(page, tarjeta(page, 'Variables'), 'la tarjeta Variables');
      await page.keyboard.press('Enter');
      await expect(tarjeta(page, 'Variables')).toHaveAttribute('aria-pressed', 'true');
      await tabHasta(page, continuar(page), '«Continuar»');
      contarSesion('S5');
      await page.keyboard.press('Enter');
      await esperarPresentacion(page, 'Variables');
      await tabHasta(page, comenzarSesion(page), '«Comenzar sesión»');
      await page.keyboard.press('Enter');
      await tabHasta(page, comenzarReflexion(page), '«Comenzar reflexión»');
      await page.keyboard.press('Enter');
      await expect(opciones(page)).toHaveCount(4);
      await expect(responder(page)).toBeDisabled();
      await captura(page, info, 'p1-pregunta');
    });
    await test.step('Paso 2: elegir B, luego A, y responder con el teclado', async () => {
      await tabHasta(page, opcion(page, 'B'), 'la opción B');
      await page.keyboard.press('Enter');
      await soloMarcada(page, 'B');
      await tabHasta(page, opcion(page, 'A'), 'la opción A', true);
      await page.keyboard.press('Enter');
      await soloMarcada(page, 'A');
      await captura(page, info, 'p2-a-elegida');
      const texto = await textoDe(page, 'A');
      await tabHasta(page, responder(page), '«Responder»');
      await page.keyboard.press('Enter');
      await comprobarEnviada(page, 'A', texto);
      await captura(page, info, 'p2-a-enviada');
    });
  });

  // Continúa la sesión de CP21: las preguntas ya se generaron al abrirla, así que no gasta más.
  test('CP31 · #97 · Terminar las preguntas de Fundamentos y ver el cierre', { tag: '@93' }, async ({}, info) => {
    const { page } = grupo;
    const total = Number((await posicion(page).innerText()).match(/de (\d+)/)![1]);
    info.annotations.push({ type: 'Preguntas de la sesión', description: String(total) });
    const cierre = page.getByRole('heading', { name: `Terminaste las ${total} preguntas` });

    await test.step('Paso 1: avanzar y responder hasta la última pregunta', async () => {
      for (let n = 2; n <= total; n++) {
        await siguiente(page).click();
        const pregunta = page.getByText(`Pregunta ${n} de ${total}`);
        await expect(cierre.or(pregunta)).toBeVisible({ timeout: ESPERA_GENERACION });
        if (await cierre.isVisible()) {
          // Los datos simulados solo traen dos preguntas; con la aplicación real tienen que ser todas.
          expect(process.env.BASE_URL, `El cierre llegó antes de la pregunta ${n} de ${total}`).toBeFalsy();
          revisar(info, `Datos simulados: el cierre llega tras ${n - 1} preguntas aunque anuncia ${total}.`);
          return;
        }
        await expect(marcada(page), 'La pregunta nueva no llega con una opción marcada').toHaveCount(0);
        await opcion(page, 'A').click();
        await responder(page).click();
        if (n < total) {
          await expect(opcion(page, 'A')).toHaveAccessibleName(/\(tu respuesta, (correcta|incorrecta)\)$/, {
            timeout: ESPERA_GENERACION,
          });
        } else {
          // Tras la última puede verse su retroalimentación o pasar directo al cierre: se registra cuál.
          await expect(cierre.or(siguiente(page))).toBeVisible({ timeout: ESPERA_GENERACION });
          const cierreDirecto = await cierre.isVisible();
          if (!cierreDirecto) {
            await captura(page, info, 'p1-ultima-enviada');
            await siguiente(page).click();
          }
          revisar(info, cierreDirecto
            ? 'El cierre aparece sin mostrar la retroalimentación de la última pregunta.'
            : 'La última pregunta mostró su retroalimentación antes del cierre.');
        }
      }
    });
    await test.step('Paso 2: comprobar la pantalla de cierre', async () => {
      await expect(cierre).toBeVisible({ timeout: ESPERA_GENERACION });
      await expect(page.getByRole('main')).toContainText('Fundamentos completados');
      await expect(page.getByRole('main')).toContainText(/Fundamentos sobre variables/i);
      await expect(etapaActual(page)).toContainText('Fundamentos');
      await expect(opciones(page)).toHaveCount(0);
      await captura(page, info, 'p2-cierre');
    });
    await test.step('Paso 3: «Volver a mis cuadernos»', async () => {
      await page.getByRole('button', { name: 'Volver a mis cuadernos' }).click();
      await expect(page).toHaveURL(/\/cuaderno\//);
      await expect(tarjeta(page, 'Variables')).toBeVisible();
    });
  });
});

// ---------- Pares para el juez: no abre sesiones ----------
test('CP24 · J1 · CA-04.2 · Distinguir sesiones nuevas de capturas repetidas', { tag: '@91' }, async ({}, info) => {
  test.skip(!SESIONES.every((s) => existsSync(rutaDe(s))), 'Bloqueado: faltan las cuatro capturas de CP04');
  const capturas = Object.fromEntries(SESIONES.map((s) => [s, JSON.parse(readFileSync(rutaDe(s), 'utf8')) as Captura]));

  // Un par sirve si son dos sesiones distintas con la misma configuración, aunque el texto coincida.
  const parValido = (a: Captura, b: Captura) =>
    a.procedencia.idSesion !== b.procedencia.idSesion &&
    (['tema', 'despliegue', 'fuente', 'escenario', 'origen'] as const).every((k) => a.procedencia[k] === b.procedencia[k]) &&
    a.visible.fase === b.visible.fase &&
    a.visible.posicion === b.visible.posicion;

  await test.step('Paso 1: formar los pares y probar el control con una copia', async () => {
    expect(new Set(SESIONES.map((s) => capturas[s].procedencia.idSesion)).size, 'Cuatro sesiones distintas').toBe(4);
    for (const [a, b] of PARES) expect(parValido(capturas[a], capturas[b]), `Par ${a}-${b}`).toBe(true);
    expect(parValido(capturas.S1, { ...capturas.S1, sesion: 'S2' }), 'Una copia de S1 no forma un par').toBe(false);
    writeFileSync(`${carpetaEvidencias('91')}/pares.json`, JSON.stringify(PARES, null, 2), 'utf8');
  });
  await test.step('Paso 2: texto igual en sesiones independientes', async () => {
    for (const [a, b] of PARES) {
      const coincide = JSON.stringify(capturas[a].visible) === JSON.stringify(capturas[b].visible);
      info.annotations.push({
        type: `Par ${a}-${b}`,
        description: coincide ? 'Texto idéntico en dos sesiones distintas: el par sigue siendo válido.' : 'Texto diferente entre sesiones.',
      });
    }
  });
});
