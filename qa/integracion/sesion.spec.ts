import { expect } from '@playwright/test';
import {
  test, abrirSelector, elegir, iniciarSesion, esperarPresentacion, abrirEscenario,
  abrirPregunta, consigna, opcion, responder, comprobarEnviada, textoDe,
} from '../tests/apoyo';

test('CI01 · Crear una sesión y recibir la retroalimentación de NestJS', { tag: ['@39', '@93'] }, async ({ page }) => {
  const post = (path: string) => page.waitForResponse(response =>
    response.url() === 'http://127.0.0.1:3100/api' + path && response.request().method() === 'POST');
  await abrirSelector(page);
  await elegir(page, 'Variables');
  const created = post('/sessions');
  await iniciarSesion(page, 'Integración');
  const creation = await created;
  expect(creation.ok()).toBeTruthy();
  const { sessionId } = await creation.json();
  expect(sessionId).toMatch(/^ses_/);
  await esperarPresentacion(page, 'Variables');
  await abrirEscenario(page);
  await abrirPregunta(page);
  await expect(consigna(page)).toContainText('Si el marcador cambia en el minuto 10');
  const text = await textoDe(page, 'B');
  await opcion(page, 'B').click();
  const answered = post('/sessions/' + sessionId + '/answers');
  await responder(page).click();
  const submission = await answered;
  expect(submission.ok()).toBeTruthy();
  const session = await submission.json();
  // La pantalla rotula las letras por posición y la petición lleva el id de la opción. Si el backend reparte las
  // posiciones, la «B» de la pantalla no tiene por qué ser la opción con id «B»: se compara con lo que se envió.
  const { optionId } = submission.request().postDataJSON();
  expect(optionId).toMatch(/^[A-D]$/);
  expect(session).toMatchObject({ sessionId, status: 'FEEDBACK_READY', answer: { selectedOptionId: optionId } });
  await comprobarEnviada(page, 'B', text);
  await expect(page.getByText(session.feedback.text, { exact: true })).toBeVisible();
});
