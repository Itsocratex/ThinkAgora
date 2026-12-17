/**
 * Casos que no pueden compartir sesión porque cambian de tema o de catálogo.
 * Con datos simulados corren siempre. Contra QA solo con SESIONES_EXTRA=1 (suman hasta 9 sesiones).
 *
 * En el Sprint 1 solo «Variables» tiene recorrido (README del equipo): los demás temas terminan en una
 * pantalla de error. Por eso estos casos van hacia «Variables». Cuando otro tema funcione, indicarlo en
 * OTRO_TEMA para que sea el destino.
 */
import { expect, type Page } from '@playwright/test';
import {
  abrirEscenario, abrirSelector, calentar, cambiarTema, captura, comenzarReflexion, continuar, elegir,
  esperarPresentacion, guardarTexto, iniciarSesion, leerEscenario, listaTemas, marcadas, migas, revisar,
  sesionLista, SESIONES_EXTRA, tarjeta, tarjetas, temaEnBarra, test,
} from './apoyo';

const OTRO_TEMA = process.env.OTRO_TEMA;
const DESTINO = OTRO_TEMA ?? 'Variables';
/** Marca primero un tema distinto del destino, para que el destino sea de verdad la última elección. */
const elegirDestino = async (page: Page) => {
  if (DESTINO === 'Variables') await elegir(page, 'Condicionales');
  await elegir(page, DESTINO);
};

test.skip(() => !SESIONES_EXTRA, 'Abre sesiones adicionales: activar con SESIONES_EXTRA=1');
test.beforeAll(async ({ browser }, info) => calentar(browser, info.project.use.baseURL));

test('CP08 · D1-R3 · CA-02.1 · Elegir desde la barra lateral y continuar (paso 2)', { tag: '@88' }, async ({ page }, info) => {
  await abrirSelector(page);
  await elegir(page, DESTINO === 'Variables' ? 'Condicionales' : 'Variables');
  await temaEnBarra(page, DESTINO).click();
  await expect(tarjeta(page, DESTINO)).toHaveAttribute('aria-pressed', 'true');
  await expect(marcadas(page)).toHaveCount(1);
  await captura(page, info, 'p2-desde-la-barra');
  await iniciarSesion(page, 'CP08');
  await esperarPresentacion(page, DESTINO);
  await captura(page, info, 'p2-presentacion');
});

test('CP09 · D1-R3, D2-R1 · CA-02.1 y CA-02.2 · Primera y última tarjeta del catálogo', { tag: '@88' }, async ({ page }, info) => {
  const nombreDe = async (cual: 'primera' | 'ultima') => {
    const boton = cual === 'primera' ? tarjetas(page).first() : tarjetas(page).last();
    return (await boton.innerText()).split('\n')[0].trim();
  };
  await test.step('Paso 1: elegir la última tarjeta', async () => {
    await abrirSelector(page);
    const ultima = await nombreDe('ultima');
    await elegir(page, ultima);
    await captura(page, info, 'p1-ultima-elegida');
    if (ultima !== OTRO_TEMA) {
      revisar(info, `«${ultima}» se puede elegir, pero su presentación no se comprueba: no tiene recorrido en este sprint.`);
      return;
    }
    await iniciarSesion(page, 'CP09 última');
    await esperarPresentacion(page, ultima);
    await captura(page, info, 'p1-ultima');
    await cambiarTema(page).click();
    await expect(listaTemas(page)).toBeVisible();
  });
  await test.step('Paso 2: elegir la primera y continuar', async () => {
    const primera = await nombreDe('primera');
    await elegir(page, primera);
    await iniciarSesion(page, 'CP09 primera');
    await esperarPresentacion(page, primera);
    await captura(page, info, 'p2-primera');
  });
});

test('CP10 · D2-R3 · CA-02.2 · Cambiar de tema mientras se prepara la sesión', { tag: '@88' }, async ({ page }, info) => {
  // Contra el backend real solo «Variables» llega a preparar una sesión: con otro tema responde de inmediato con un
  // error («La solicitud contiene datos inválidos») y nunca aparece la pantalla de preparación. Por eso, sin
  // OTRO_TEMA, el tema que se cancela es Variables. Con datos simulados no hay esa restricción.
  const sinSegundoTema = !!process.env.BASE_URL && !OTRO_TEMA;
  const inicial = sinSegundoTema ? 'Variables' : DESTINO === 'Variables' ? 'Condicionales' : 'Variables';
  await test.step('Paso 1: pulsar «Cambiar tema» durante la preparación', async () => {
    await abrirSelector(page);
    await elegir(page, inicial);
    await iniciarSesion(page, 'CP10 cancelada');
    await expect(cambiarTema(page), 'No aparece la pantalla de preparación (#69)').toBeVisible();
    await expect(sesionLista(page), 'La espera terminó antes de poder cambiar de tema').toHaveCount(0);
    await cambiarTema(page).click();
    await expect(listaTemas(page)).toBeVisible();
    await page.mouse.move(0, 0);
    // Diseño: el tema anterior figura como elección de retorno. No detiene el resto del caso.
    await expect.soft(tarjeta(page, inicial)).toHaveAttribute('aria-pressed', 'true');
    await captura(page, info, 'p1-regreso-al-selector');
  });
  await test.step('Paso 2: la última elección gobierna presentación y escenario', async () => {
    if (sinSegundoTema) {
      // Con un solo tema con recorrido no se puede distinguir cuál elección gobierna. No se abre otra sesión.
      revisar(info, 'Paso 2 bloqueado: requiere un segundo tema con recorrido (indicarlo en OTRO_TEMA).');
      return;
    }
    await elegir(page, DESTINO);
    await iniciarSesion(page, 'CP10 nueva');
    await esperarPresentacion(page, DESTINO);
    // Espera fija a propósito: da tiempo a que llegue una respuesta tardía del tema anterior.
    await page.waitForTimeout(5_000);
    await expect(migas(page)).toContainText(DESTINO);
    await expect(migas(page)).not.toContainText(inicial);
    await captura(page, info, 'p2-presentacion');
    await abrirEscenario(page);
    await expect(migas(page)).toContainText(DESTINO);
    await captura(page, info, 'p2-escenario');
  });
});

test('CP11 · D2-R3 · CA-02.2 y CA-03.1 · Regresar desde la sesión lista o el escenario', { tag: '@89' }, async ({ page }, info) => {
  // Abre 4 sesiones seguidas y cada preparación tarda cerca de 75 s: 300 s no alcanzan.
  test.setTimeout(600_000);
  await test.step('Paso 1: «Cambiar tema» con la sesión lista', async () => {
    await abrirSelector(page);
    await elegir(page, 'Variables');
    await iniciarSesion(page, 'CP11 lista');
    await esperarPresentacion(page, 'Variables');
    await cambiarTema(page).click();
    await expect(listaTemas(page)).toBeVisible();
    await elegirDestino(page);
    await iniciarSesion(page, 'CP11 tras la lista');
    await esperarPresentacion(page, DESTINO);
    await captura(page, info, 'p1-nueva-presentacion');
  });
  await test.step('Paso 2: «Cambiar tema» desde el escenario', async () => {
    await abrirSelector(page);
    await elegir(page, 'Variables');
    await iniciarSesion(page, 'CP11 escenario');
    await esperarPresentacion(page, 'Variables');
    await abrirEscenario(page);
    await captura(page, info, 'p2-escenario-inicial');
    await cambiarTema(page).click();
    await expect(listaTemas(page), 'Debe salir del escenario antes de la reflexión').toBeVisible();
    await expect(comenzarReflexion(page)).toHaveCount(0);
    await elegirDestino(page);
    await iniciarSesion(page, 'CP11 tras el escenario');
    await esperarPresentacion(page, DESTINO);
    await abrirEscenario(page);
    await expect(migas(page)).toContainText(DESTINO);
    await captura(page, info, 'p2-escenario-nuevo');
    const { titulo, texto } = await leerEscenario(page);
    await guardarTexto(info, 'p2-texto', `${titulo}\n\n${texto}`);
    revisar(info, `Confirmar que el escenario corresponde a ${DESTINO}.`);
  });
});

test('CP26 · D1-R2, D1-R3 · CA-02.1 · Continuar con un solo tema disponible', { tag: '@88' }, async ({ page }, info) => {
  const ruta = process.env.RUTA_CUADERNO_UN_TEMA;
  test.skip(!ruta, 'Bloqueado: requiere en QA un cuaderno con un solo tema (RUTA_CUADERNO_UN_TEMA)');
  await abrirSelector(page, ruta!);
  await expect(tarjetas(page)).toHaveCount(1);
  await expect(continuar(page)).toBeDisabled();
  await captura(page, info, 'p1-estado-inicial');
  await elegir(page, 'Variables');
  await captura(page, info, 'p1-tarjeta-elegida');
  await iniciarSesion(page, 'CP26');
  await esperarPresentacion(page, 'Variables');
  await captura(page, info, 'p1-presentacion');
});
