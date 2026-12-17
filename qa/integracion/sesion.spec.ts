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
  // La pantalla rotula las letras por posición y la petición lleva el id de cada opción. El backend puede repartir
  // las posiciones, así que la «B» de la pantalla no tiene por qué ser la opción con id «B»: el id real es el de la
  // segunda alternativa que entrega el backend, sin suponer posiciones fijas.
  const estado = await (await page.request.get('http://127.0.0.1:3100/api/sessions/' + sessionId)).json();
  const pregunta = estado.currentQuestion;
  const elegida = pregunta.options[1];
  const text = await textoDe(page, 'B');
  expect(text).toBe(elegida.text);
  await opcion(page, 'B').click();
  const answered = post('/sessions/' + sessionId + '/answers');
  await responder(page).click();
  const submission = await answered;
  expect(submission.ok()).toBeTruthy();
  const session = await submission.json();
  // Solicitud, respuesta y pantalla coinciden con la alternativa elegida.
  expect(submission.request().postDataJSON()).toMatchObject({ questionId: pregunta.id, optionId: elegida.id });
  expect(session).toMatchObject({
    sessionId, status: 'FEEDBACK_READY', answer: { questionId: pregunta.id, selectedOptionId: elegida.id },
  });
  await comprobarEnviada(page, 'B', text);
  // Los datos del CI incluyen el id de la alternativa en la retroalimentación de cada distractor.
  if (!session.answer.isCorrect) expect(session.feedback.text).toContain(`eliges ${elegida.id}`);
  await expect(page.getByText(session.feedback.text, { exact: true })).toBeVisible();
});
