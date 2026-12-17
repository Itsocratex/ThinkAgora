/**
 * Casos que esperan datos o condiciones que QA todavía no tiene.
 */
import { expect } from '@playwright/test';
import {
  abrirEscenario, abrirPregunta, abrirSelector, captura, consigna, continuar, elegir, esperarPresentacion,
  iniciarSesion, LETRAS, marcadas, opcion, revisar, soloMarcada, tarjetas,
  test,
} from './apoyo';

test('CP12 · D3-R3 · CA-03.1 · Recuperar la preparación y la carga del escenario', { tag: '@89' }, async ({ page }, info) => {
  test.skip(!process.env.PROBAR_ERRORES, 'Bloqueado: falta el reintento (#70) y una forma de provocar el fallo en QA');
  await test.step('Paso 1: cortar la conexión, restaurarla y reintentar', async () => {
    await abrirSelector(page);
    await elegir(page, 'Variables');
    await page.context().setOffline(true);
    await iniciarSesion(page, 'CP12');
    // El prototipo no define estos textos: ajustar cuando #70 esté integrada.
    await expect(page.getByRole('heading', { name: /No pudimos crear la sesión|No fue posible preparar/ })).toBeVisible({ timeout: 30_000 });
    await captura(page, info, 'p1-error');
    await page.context().setOffline(false);
    await page.getByRole('button', { name: 'Reintentar' }).click();
    await esperarPresentacion(page, 'Variables');
    await captura(page, info, 'p1-recuperada');
  });
  // Paso 2 (fallo al generar el escenario): no se puede provocar desde el navegador; queda manual.
  revisar(info, 'Paso 2 pendiente: requiere que backend provoque el fallo de generación.');
});

test('CP15 · D4-R2, D5-R1, D5-R5 · CA-04.1 y CA-05.1 · Leer una consigna larga y las cuatro opciones', { tag: '@93' }, async ({ page }, info) => {
  const final = process.env.CONSIGNA_FINAL;
  test.skip(!final, 'Bloqueado: requiere en QA una pregunta larga (CONSIGNA_FINAL = su frase final)');
  await abrirSelector(page);
  await elegir(page, 'Variables');
  await iniciarSesion(page, 'CP15');
  await esperarPresentacion(page, 'Variables');
  await abrirEscenario(page);
  await abrirPregunta(page);
  await test.step('Paso 1: leer la consigna y las opciones hasta el final', async () => {
    await expect(consigna(page)).toContainText(final!);
    for (const l of LETRAS) {
      await opcion(page, l).scrollIntoViewIfNeeded();
      await expect(opcion(page, l)).toBeInViewport();
      await captura(page, info, `p1-opcion-${l}`);
    }
  });
  await test.step('Paso 2: elegir D y volver a la consigna', async () => {
    await opcion(page, 'D').click();
    await consigna(page).scrollIntoViewIfNeeded();
    await expect(consigna(page)).toContainText(final!);
    await soloMarcada(page, 'D');
    await captura(page, info, 'p2-consigna-y-d');
    revisar(info, 'Confirmar en las capturas que comillas y finales de frase se leen completos.');
  });
});

test('CP25 · D1-R1 · CA-02.1 · Abrir un cuaderno sin temas disponibles', { tag: '@88' }, async ({ page }, info) => {
  const ruta = process.env.RUTA_CUADERNO_SIN_TEMAS;
  test.skip(!ruta, 'Bloqueado: requiere en QA un cuaderno sin temas (RUTA_CUADERNO_SIN_TEMAS)');
  await page.goto(ruta!);
  await page.waitForLoadState('networkidle');
  await expect(marcadas(page)).toHaveCount(0);
  await expect(tarjetas(page)).toHaveCount(0);
  // El botón puede no existir; si existe, debe estar deshabilitado.
  for (const boton of await continuar(page).all()) await expect(boton).toBeDisabled();
  await captura(page, info, 'p1-catalogo-vacio');
});

test('CP16 · D4-R3 · CA-04.1 · Recuperar una primera pregunta inválida', { tag: '@91' }, async () => {
  // Pasos: iniciar la reflexión con una pregunta inválida, comprobar el error y que no se pueda
  // responder; restablecer, reintentar y ver la consigna con sus cuatro alternativas.
  test.skip(true, 'Bloqueado: falta el reintento de la pregunta (#75) y una condición controlada de backend');
});

test('CP17 · D5-R2 a D5-R4 · CA-05.1 · Detectar una pregunta sin respuesta única', { tag: '@93' }, async () => {
  // Es un juicio de QA sobre preguntas de control; se registra en la hoja de CP05.
  test.skip(true, 'Manual: requiere preguntas de control con dos o cero respuestas defendibles');
});

test('CP27 · D4-R3, D5-R5 · CA-05.1 · Detectar alternativas incompletas o sobrantes', { tag: '@93' }, async () => {
  // Pasos: preguntas con tres opciones, con cinco y con una vacía; debe aparecer un error con
  // reintento y no poder enviarse.
  test.skip(true, 'Bloqueado: requiere que backend entregue preguntas inválidas y el reintento (#75)');
});
