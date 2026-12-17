require('reflect-metadata');
const assert = require('node:assert/strict');
const { readFile, readdir, rmdir, unlink } = require('node:fs/promises');
const { join } = require('node:path');
const { test } = require('node:test');
const { Logger } = require('@nestjs/common');
const { Test } = require('@nestjs/testing');
const { AppModule } = require('../dist/app.module.js');
const { CatalogService } = require('../dist/catalog/catalog.service.js');
const { createHttpServer } = require('../dist/http/http-server.js');
const { MockLlmProvider } = require('../dist/llm/adapters/mock-llm.provider.js');
const { LlmConfig } = require('../dist/llm/config/llm.config.js');
const { LLM_PROVIDER } = require('../dist/llm/interfaces/llm-provider.js');
const { SessionPreparationService } = require('../dist/sessions/session-preparation.service.js');
const { SESSION_REPOSITORY } = require('../dist/sessions/repositories/session.repository.js');
const { RUBRIC_VERSION } = require('../dist/tutoring/graphs/learning-path/learning-path.contracts.js');
const { DETERMINISTIC_FALLBACK_FEEDBACK } = require('../dist/tutoring/validators/learning-path.validator.js');

const { compactReport, requestedScope } = require('../test-support/evaluation-wire.cjs');
const { tutorWire } = require('../test-support/tutor-wire.cjs');

function mockSessionLlm(respond) {
  return new MockLlmProvider(async (request, options) => {
    const response = await respond(request, options);
    return {
      ...response, output: request.agent === 'tutor'
        ? tutorWire(response.output, true) : compactReport(response.output, requestedScope(request)),
    };
  });
}
const canonicalOptions = options => [...options].sort((a, b) => a.id.localeCompare(b.id));
const evidenceRoot = join(__dirname, '..', '.artifacts', 'generated-sessions');
const captureEnv = { NODE_ENV: 'development', THINKAGORA_CAPTURE_SESSION_EVIDENCE: 'true' };

async function sessionEvidenceDirectories(sessionId) {
  assert.match(sessionId, /^ses_[a-f\d-]+$/);
  const entries = await readdir(evidenceRoot, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  return entries.filter(entry => entry.isDirectory() && entry.name.includes(`--${sessionId}--`))
    .map(entry => join(evidenceRoot, entry.name));
}

async function readSessionEvidence(context, sessionId, invalidOutputAttempts = []) {
  const directories = await sessionEvidenceDirectories(sessionId);
  assert.equal(directories.length, 1);
  const [directory] = directories;
  const files = await readdir(directory);
  context.after(async () => {
    await Promise.all(files.map(file => unlink(join(directory, file))));
    await rmdir(directory);
  });
  assert.deepEqual(files.sort(), ['backend-validation.json', 'evaluator-input.json', 'evaluator-output.json',
    'execution-trace.json', 'input.json', 'summary.json', 'tutor-output.json',
    ...invalidOutputAttempts.map(attempt => `invalid-output-attempt-${attempt}.json`)].sort());
  return async name => JSON.parse(await readFile(join(directory, `${name}.json`), 'utf8'));
}
const basketballScenario = {
  title: 'El marcador de un partido de básquet',
  description: 'Eres responsable de registrar los datos de tu equipo durante un partido de básquet. En una pizarra anotas sus puntos y los actualizas conforme avanza el juego. Usaremos esta situación para reflexionar sobre cómo un programa guarda, consulta y cambia datos.',
};

const mockEnv = {
  LLM_TUTOR_MODEL: 'claude-tutor-fixture',
  LLM_TUTOR_MAX_OUTPUT_TOKENS: '20',
  LLM_TUTOR_TIMEOUT_MS: '500',
  LLM_EVALUATOR_MODEL: 'claude-evaluator-fixture',
  LLM_EVALUATOR_MAX_OUTPUT_TOKENS: '20',
  LLM_EVALUATOR_TIMEOUT_MS: '500',
  LLM_EXECUTION_MAX_TOKENS: '1000',
};

function makeSixQuestionCandidate() {
  const optionIds = ['A', 'B', 'C', 'D'];
  return {
    conceptualPlan: {
      prioritizationRationale: 'Prioriza identificador, valor y reasignación de variables.',
      concepts: [{ id: 'c1', concept: 'Variable', objective: 'Comprender almacenamiento y reasignación' }],
    },
    narrativeContext: {
      title: 'El marcador del partido',
      description: 'Eres el encargado de registrar y actualizar los goles.',
      mappings: [{ academicConcept: 'Variable', narrativeElement: 'Casilla identificada del marcador' }],
      limitations: ['No cubre tipos de datos complejos.'],
    },
    questions: Array.from({ length: 6 }, (_, index) => ({
      id: `q_0${index + 1}`,
      conceptIds: ['c1'],
      statement: `Si el marcador cambia en el minuto ${(index + 1) * 10}, ¿qué ocurre con la variable?`,
      options: optionIds.map(optionId => (optionId === 'A'
        ? { id: optionId, text: `Actualiza el valor manteniendo el nombre (${index + 1}).` }
        : {
          id: optionId,
          text: `Distractor ${optionId} (${index + 1})`,
          possibleMisconception: `Confusión ${optionId}`,
          feedback: `¿Qué permanece en el marcador si eliges ${optionId}?`,
        })),
      correctOptionId: 'A',
      academicJustification: 'La reasignación cambia el valor conservando el identificador.',
      sourceIds: ['variables-001'],
    })),
  };
}

function makePassingReport(candidate) {
  return {
    rubricVersion: RUBRIC_VERSION,
    questionChecks: candidate.questions.map(question => ({
      questionId: question.id,
      criteria: {
        academicFidelity: 1,
        conceptualAlignment: 1,
        reflection: 1,
        clarity: 1,
        uniqueCorrectAnswer: 1,
        distractorQuality: 1,
        indirectness: 1,
        narrativeConsistency: 1,
      },
    })),
    feedbackChecks: candidate.questions.flatMap(question =>
      question.options
        .filter(option => option.id !== question.correctOptionId)
        .map(option => ({
          questionId: question.id,
          optionId: option.id,
          criteria: {
            relevance: 1,
            academicFidelity: 1,
            indirectness: 1,
            usefulness: 1,
            clarity: 1,
            diagnosticPrudence: 1,
          },
        }))),
    globalChecks: { coverage: 1, progression: 1, coherence: 1 },
    issues: [],
    suggestions: [],
  };
}

async function startTestServer(context, configureBuilder = builder => builder, options = {}) {
  context.mock.method(Logger.prototype, 'log', options.onLog ?? (() => {}));
  const builder = configureBuilder(Test.createTestingModule({ imports: [AppModule] }));
  const env = Object.entries(options.env ?? {}).map(([key, value]) => [key, value, process.env[key]]);
  let moduleRef;
  try {
    for (const [key, value] of env) process.env[key] = value;
    moduleRef = await builder.compile();
  } finally {
    for (const [key, , previous] of env) {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    }
  }
  const server = createHttpServer(moduleRef);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  context.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await moduleRef.close();
  });

  return {
    baseUrl,
    moduleRef,
    preparation: moduleRef.get(SessionPreparationService),
  };
}

function postAnswer(baseUrl, sessionId, body) {
  return fetch(`${baseUrl}/sessions/${sessionId}/answers`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('HTTP catalog returns the four public topics of Programación and rejects unknown subjects', async (context) => {
  const { baseUrl } = await startTestServer(context);

  const health = await fetch(`${baseUrl}/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: 'ok', component: 'backend' });

  const subjectsRes = await fetch(`${baseUrl}/subjects`);
  assert.equal(subjectsRes.status, 200);
  assert.deepEqual(await subjectsRes.json(), {
    subjects: [{ id: 'sub_01', name: 'Programación' }],
  });

  const topicsRes = await fetch(`${baseUrl}/subjects/sub_01/topics`);
  assert.equal(topicsRes.status, 200);
  assert.deepEqual(await topicsRes.json(), {
    topics: [
      {
        id: 'topic_01',
        name: 'Variables',
        description: '¿Cómo guarda y actualiza un programa un dato que cambia mientras se ejecuta?',
      },
      {
        id: 'topic_02',
        name: 'Condicionales',
        description: '¿Cómo decide un programa qué camino tomar según una condición lógica?',
      },
      {
        id: 'topic_03',
        name: 'Bucles e interacción',
        description: '¿Cómo repite un programa un bloque de instrucciones sin duplicar código?',
      },
      {
        id: 'topic_04',
        name: 'Funciones y parámetros',
        description: '¿Cómo organizamos instrucciones reutilizables que reciben datos y devuelven un resultado?',
      },
    ],
  });

  const missingSubjectRes = await fetch(`${baseUrl}/subjects/sub_inexistente/topics`);
  assert.equal(missingSubjectRes.status, 404);
  assert.deepEqual(await missingSubjectRes.json(), {
    statusCode: 404,
    code: 'RESOURCE_NOT_FOUND',
    message: 'El recurso solicitado no está disponible.',
  });
});

test('HTTP POST /sessions validates payload, subject existence and topic existence', async (context) => {
  const { baseUrl } = await startTestServer(context);

  const invalidJson = await fetch(`${baseUrl}/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{bad json',
  });
  assert.equal(invalidJson.status, 400);
  assert.equal((await invalidJson.json()).code, 'INVALID_REQUEST');

  const missingField = await fetch(`${baseUrl}/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subjectId: 'sub_01' }),
  });
  assert.equal(missingField.status, 400);
  assert.equal((await missingField.json()).code, 'INVALID_REQUEST');

  const missingSubject = await fetch(`${baseUrl}/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subjectId: 'sub_99', topicId: 'topic_01' }),
  });
  assert.equal(missingSubject.status, 404);
  assert.equal((await missingSubject.json()).code, 'RESOURCE_NOT_FOUND');

  const missingTopic = await fetch(`${baseUrl}/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subjectId: 'sub_01', topicId: 'topic_inexistente' }),
  });
  assert.equal(missingTopic.status, 404);
  assert.deepEqual(await missingTopic.json(), {
    statusCode: 404,
    code: 'TOPIC_NOT_FOUND',
    message: 'El tema solicitado no existe.',
  });

  for (const topicId of ['topic_02', 'topic_03', 'topic_04']) {
    const topicWithoutMaterial = await fetch(`${baseUrl}/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subjectId: 'sub_01', topicId }),
    });
    assert.equal(topicWithoutMaterial.status, 400);
    assert.deepEqual(await topicWithoutMaterial.json(), {
      statusCode: 400,
      code: 'INVALID_REQUEST',
      message: 'La solicitud contiene datos inválidos.',
    });
  }

  const missingSession = await fetch(`${baseUrl}/sessions/ses_inexistente`);
  assert.equal(missingSession.status, 404);
  assert.deepEqual(await missingSession.json(), {
    statusCode: 404,
    code: 'SESSION_NOT_FOUND',
    message: 'La sesión solicitada no existe.',
  });
});

test('Full HTTP flow uses real wired TutoringModule collaborators: catalog -> 202 PREPARING -> AWAITING_ANSWER', async (context) => {
  const candidate = makeSixQuestionCandidate();
  const report = makePassingReport(candidate);
  const llmCalls = [];
  let releaseTutor;
  const tutorGate = new Promise((resolve) => { releaseTutor = resolve; });

  const provider = mockSessionLlm(async (request) => {
    llmCalls.push({ agent: request.agent, userMessage: request.messages[1].content });
    if (request.agent === 'tutor') {
      await tutorGate;
      return { output: candidate, usage: { inputTokens: 10, outputTokens: 10 } };
    }
    return { output: report, usage: { inputTokens: 10, outputTokens: 10 } };
  });

  // Override ONLY LLM_PROVIDER and LlmConfig; TutorAgent, EvaluatorAgent and LearningPathValidator are wired by TutoringModule.
  const { baseUrl, preparation } = await startTestServer(context, builder =>
    builder
      .overrideProvider(LLM_PROVIDER).useValue(provider)
      .overrideProvider(LlmConfig).useValue(new LlmConfig(mockEnv)));

  // 1. Discover the available topics and send only the final choice when continuing.
  const { subjects } = await (await fetch(`${baseUrl}/subjects`)).json();
  const { topics } = await (await fetch(`${baseUrl}/subjects/${subjects[0].id}/topics`)).json();
  assert.ok(topics.some(topic => topic.name === 'Condicionales'));
  const variables = topics.find(topic => topic.name === 'Variables');
  assert.ok(variables);
  assert.equal(llmCalls.length, 0);

  // 2. Create session -> immediate HTTP 202 PREPARING.
  const createRes = await fetch(`${baseUrl}/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subjectId: subjects[0].id, topicId: variables.id }),
  });
  assert.equal(createRes.status, 202);
  const created = await createRes.json();
  assert.equal(created.status, 'PREPARING');
  assert.match(created.sessionId, /^ses_/);

  // 3. Poll while still preparing -> HTTP 200 PREPARING with null scenario/progress/question.
  const preparingRes = await fetch(`${baseUrl}/sessions/${created.sessionId}`);
  assert.equal(preparingRes.status, 200);
  assert.equal(preparingRes.headers.get('cache-control'), 'no-store');
  const preparingBody = await preparingRes.json();
  assert.equal(preparingBody.status, 'PREPARING');
  assert.equal(preparingBody.topicId, variables.id);
  assert.equal(preparingBody.scenario, null);
  assert.equal(preparingBody.progress, null);
  assert.equal(preparingBody.currentQuestion, null);
  assert.equal(preparingBody.error, null);

  const earlyAnswer = await postAnswer(baseUrl, created.sessionId, { questionId: 'q_01', optionId: 'A' });
  assert.equal(earlyAnswer.status, 409);
  assert.equal((await earlyAnswer.json()).code, 'INVALID_SESSION_STATE');
  assert.deepEqual(await (await fetch(`${baseUrl}/sessions/${created.sessionId}`)).json(), preparingBody);

  // 4. Complete async preparation through real wired LearningPathGraph.
  releaseTutor();
  await preparation.waitForPreparation(created.sessionId);

  // 5. Poll prepared session -> HTTP 200 AWAITING_ANSWER with scenario, progress and first question only.
  const readyRes = await fetch(`${baseUrl}/sessions/${created.sessionId}`);
  assert.equal(readyRes.status, 200);
  const readyBody = await readyRes.json();
  assert.equal(readyBody.status, 'AWAITING_ANSWER');
  assert.equal(readyBody.phase, 'FUNDAMENTALS');
  assert.deepEqual(readyBody.scenario, basketballScenario);
  assert.deepEqual(readyBody.progress, {
    currentQuestion: 1,
    answeredQuestions: 0,
    totalQuestions: 6,
  });
  assert.equal(readyBody.currentQuestion.id, 'q_01');
  assert.equal(readyBody.currentQuestion.options.length, 4);
  assert.equal(readyBody.answer, null);
  assert.equal(readyBody.feedback, null);
  assert.equal(readyBody.error, null);

  // Ensure private tutoring details are not exposed over HTTP.
  const readyJson = JSON.stringify(readyBody);
  assert.doesNotMatch(readyJson, /correctOptionId|academicJustification|possibleMisconception|q_02/);

  // Verify Tutoring received the Variables academic material and ran only during PREPARING.
  assert.deepEqual(llmCalls.map(call => call.agent), ['tutor', 'evaluator']);
  assert.ok(llmCalls[0].userMessage.includes('<predefined_narrative>'));
  assert.ok(llmCalls[1].userMessage.includes(`"title":"${basketballScenario.title}"`));
  assert.ok(llmCalls[1].userMessage.includes(`"description":"${basketballScenario.description}"`));
  assert.ok(llmCalls[0].userMessage.includes('variables-001'));
  assert.ok(llmCalls[1].userMessage.includes('variables-001'));

  // Re-reading the session must not invoke the LLM again (D09).
  const secondRead = await fetch(`${baseUrl}/sessions/${created.sessionId}`);
  assert.equal(secondRead.status, 200);
  assert.deepEqual(await secondRead.json(), readyBody);
  assert.equal(llmCalls.length, 2);
});

test('HTTP POST /sessions/:sessionId/answers records exactly one answer and returns only its feedback', async (context) => {
  const candidate = makeSixQuestionCandidate();
  const report = makePassingReport(candidate);
  const llmCalls = [];
  const provider = mockSessionLlm(async ({ agent }) => {
    llmCalls.push(agent);
    return { output: agent === 'tutor' ? candidate : report, usage: { inputTokens: 10, outputTokens: 10 } };
  });
  const { baseUrl, preparation, moduleRef } = await startTestServer(context, builder =>
    builder
      .overrideProvider(LLM_PROVIDER).useValue(provider)
      .overrideProvider(LlmConfig).useValue(new LlmConfig(mockEnv)));
  const repository = moduleRef.get(SESSION_REPOSITORY);

  async function prepareSession() {
    const response = await fetch(`${baseUrl}/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subjectId: 'sub_01', topicId: 'topic_01' }),
    });
    assert.equal(response.status, 202);
    const { sessionId } = await response.json();
    await preparation.waitForPreparation(sessionId);
    const session = await (await fetch(`${baseUrl}/sessions/${sessionId}`)).json();
    assert.equal(session.status, 'AWAITING_ANSWER');
    return session;
  }

  async function assertError(response, statusCode, code) {
    assert.equal(response.status, statusCode);
    const body = await response.json();
    assert.deepEqual(Object.keys(body).sort(), ['code', 'message', 'statusCode']);
    assert.equal(body.statusCode, statusCode);
    assert.equal(body.code, code);
    assert.equal(typeof body.message, 'string');
  }

  function assertStored(before, answer, feedback) {
    const stored = repository.findById(before.id).snapshot();
    assert.deepEqual(stored, {
      ...before,
      version: before.version + 1,
      status: 'FEEDBACK_READY',
      answeredQuestionsCount: before.answeredQuestionsCount + 1,
      currentAnswer: answer,
      currentFeedback: feedback,
    });
  }

  const cases = [
    { optionId: 'A', isCorrect: true, feedback: {
      type: 'CONFIRMATION', text: 'Elegiste la opción que describe con mayor precisión el concepto.',
    } },
    { optionId: 'B', isCorrect: false, feedback: {
      type: 'SOCRATIC', text: candidate.questions[0].options[1].feedback,
    } },
  ];

  for (const { optionId, isCorrect, feedback } of cases) {
    await context.test(`confirms ${optionId} with ${feedback.type} and keeps the active question`, async () => {
      const awaiting = await prepareSession();
      const { sessionId, currentQuestion: { id: questionId } } = awaiting;
      const before = repository.findById(sessionId).snapshot();
      const callsBeforeAnswer = llmCalls.length;
      const response = await postAnswer(baseUrl, sessionId, { questionId, optionId });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const answer = { questionId, selectedOptionId: optionId, isCorrect };
      const confirmed = await response.json();
      assert.deepEqual(confirmed, {
        ...awaiting,
        status: 'FEEDBACK_READY',
        progress: { currentQuestion: 1, answeredQuestions: 1, totalQuestions: 6 },
        answer,
        feedback,
      });
      assert.deepEqual(canonicalOptions(confirmed.currentQuestion.options), candidate.questions[0].options.map(({ id, text }) => ({ id, text })));
      assert.doesNotMatch(JSON.stringify(confirmed), /correctOptionId|academicJustification|possibleMisconception|q_02|variables-001|rubricVersion|eliges C/);
      assertStored(before, answer, feedback);

      await assertError(await postAnswer(baseUrl, sessionId, { questionId, optionId: 'D' }), 409, 'ANSWER_ALREADY_REGISTERED');
      await assertError(await postAnswer(baseUrl, sessionId, { questionId: 'q_02', optionId: 'A' }), 409, 'INVALID_SESSION_STATE');
      assert.deepEqual(await (await fetch(`${baseUrl}/sessions/${sessionId}`)).json(), confirmed);
      assertStored(before, answer, feedback);
      assert.equal(llmCalls.length, callsBeforeAnswer);
    });
  }

  await context.test('rejects invalid commands before any write', async () => {
    const { sessionId } = await prepareSession();
    const before = repository.findById(sessionId).snapshot();
    const callsBeforeAnswer = llmCalls.length;
    await assertError(await postAnswer(baseUrl, 'ses_missing', { questionId: 'q_01', optionId: 'A' }), 404, 'SESSION_NOT_FOUND');
    await assertError(await postAnswer(baseUrl, sessionId, { questionId: 'q_02', optionId: 'A' }), 409, 'INVALID_SESSION_STATE');
    for (const body of [
      { questionId: 'q_01', optionId: 'unknown' },
      { questionId: 'q_01', optionId: '' },
      { questionId: 'q_01' },
      { questionId: 'q_01', optionId: 'A', isCorrect: true },
      { questionId: 1, optionId: 'A' },
    ]) {
      await assertError(await postAnswer(baseUrl, sessionId, body), 400, 'INVALID_REQUEST');
    }
    const malformed = await fetch(`${baseUrl}/sessions/${sessionId}/answers`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad json',
    });
    await assertError(malformed, 400, 'INVALID_REQUEST');
    const wrongMethod = await fetch(`${baseUrl}/sessions/${sessionId}/answers`);
    await assertError(wrongMethod, 405, 'INVALID_REQUEST');
    assert.equal(wrongMethod.headers.get('allow'), 'POST');
    assert.deepEqual(repository.findById(sessionId).snapshot(), before);
    assert.equal(llmCalls.length, callsBeforeAnswer);
  });

  await context.test('two simultaneous submissions persist only the winning option', async () => {
    const { sessionId } = await prepareSession();
    const before = repository.findById(sessionId).snapshot();
    const callsBeforeAnswer = llmCalls.length;
    const responses = await Promise.all(['A', 'B'].map(optionId =>
      postAnswer(baseUrl, sessionId, { questionId: 'q_01', optionId })));
    assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
    await assertError(responses.find(response => response.status === 409), 409, 'ANSWER_ALREADY_REGISTERED');
    const winner = await responses.find(response => response.status === 200).json();
    assertStored(before, winner.answer, winner.feedback);
    assert.equal(llmCalls.length, callsBeforeAnswer);
  });

  await context.test('a lost version comparison reads the persisted winner and reports a duplicate', async (subtest) => {
    const { sessionId } = await prepareSession();
    const before = repository.findById(sessionId).snapshot();
    const update = repository.update.bind(repository);
    subtest.mock.method(repository, 'update', (session, expectedVersion) => {
      const winner = repository.findById(session.id);
      assert.equal(winner.submitAnswer('q_01', 'B'), 'RECORDED');
      assert.equal(update(winner, expectedVersion), true);
      assert.equal(update(session, expectedVersion), false);
      return false;
    });

    await assertError(await postAnswer(baseUrl, sessionId, { questionId: 'q_01', optionId: 'A' }), 409, 'ANSWER_ALREADY_REGISTERED');
    assertStored(before, { questionId: 'q_01', selectedOptionId: 'B', isCorrect: false }, cases[1].feedback);
  });
});

const tutorOnlyEnv = { NODE_ENV: 'development', THINKAGORA_EXPERIMENTAL_TUTOR_ONLY: 'true' };

async function verifyCompleteInteraction(context, env, experimental) {
  const candidate = makeSixQuestionCandidate();
  const report = makePassingReport(candidate);
  const calls = [];
  const logs = [];
  const provider = mockSessionLlm(async ({ agent }) => {
    calls.push(agent);
    if (experimental) assert.equal(agent, 'tutor');
    return { output: agent === 'tutor' ? candidate : report, usage: { inputTokens: 10, outputTokens: 10 } };
  });
  const { baseUrl, preparation, moduleRef } = await startTestServer(context, builder =>
    builder
      .overrideProvider(LLM_PROVIDER).useValue(provider)
      .overrideProvider(LlmConfig).useValue(new LlmConfig(mockEnv)), { env, onLog: entry => logs.push(entry) });
  const created = await fetch(`${baseUrl}/sessions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subjectId: 'sub_01', topicId: 'topic_01' }),
  });
  assert.equal(created.status, 202);
  const { sessionId } = await created.json();
  await preparation.waitForPreparation(sessionId);
  const preparationCalls = experimental ? ['tutor'] : ['tutor', 'evaluator'];
  assert.deepEqual(calls, preparationCalls);
  const experimentalPublications = logs.filter(entry => entry.event === 'learning-path.experimental-published');
  assert.equal(experimentalPublications.length, experimental ? 1 : 0);
  if (experimental) {
    assert.equal(experimentalPublications[0].sessionId, sessionId);
    assert.equal(experimentalPublications[0].pedagogicalEvaluation, 'NOT_RUN');
    const read = await readSessionEvidence(context, sessionId);
    const summary = await read('summary');
    assert.equal(summary.sessionId, sessionId);
    assert.equal(summary.evaluation, 'NOT_RUN');
    assert.equal(summary.rubricVersion, null);
    assert.deepEqual(summary.versions, [{ agent: 'tutor', model: 'claude-tutor-fixture', promptVersion: 'TutorPrompt-v5' }]);
    assert.deepEqual({ ...summary.published.candidate, questions: summary.published.candidate.questions.map(question => ({ ...question, options: canonicalOptions(question.options) })) }, {
      ...candidate, narrativeContext: basketballScenario,
    });
    assert.deepEqual(await read('evaluator-output'), { evaluation: 'NOT_RUN', reports: [] });
    const { metrics } = await read('execution-trace');
    assert.deepEqual([metrics.calls, metrics.retries, metrics.inputTokens, metrics.outputTokens], [1, 0, 10, 10]);
  } else {
    assert.deepEqual(await sessionEvidenceDirectories(sessionId), []);
  }

  const repository = moduleRef.get(SESSION_REPOSITORY);
  const snapshot = () => repository.findById(sessionId).snapshot();
  const sessionUrl = `${baseUrl}/sessions/${sessionId}`;
  const review = questionId => fetch(`${sessionUrl}/questions/${questionId}`);
  const advance = (body, url = sessionUrl) => fetch(`${url}/advance`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  async function expectError(response, status, code) {
    assert.equal(response.status, status);
    const body = await response.json();
    assert.equal(body.statusCode, status);
    assert.equal(body.code, code);
  }

  let session = await (await fetch(sessionUrl)).json();
  assert.deepEqual(Object.keys(session).sort(), [
    'answer', 'currentQuestion', 'error', 'feedback', 'phase', 'progress', 'scenario', 'sessionId',
    'status', 'subjectId', 'topicId',
  ]);
  let stored = snapshot();
  await expectError(await advance({ questionId: 'q_01' }), 409, 'INVALID_SESSION_STATE');
  await expectError(await advance({}), 400, 'INVALID_REQUEST');
  await expectError(await advance({ questionId: 'q_01', next: 'q_03' }), 400, 'INVALID_REQUEST');
  await expectError(await advance({ questionId: 'q_01' }, `${baseUrl}/sessions/missing`), 404, 'SESSION_NOT_FOUND');
  await expectError(await review('q_01'), 404, 'RESOURCE_NOT_FOUND');
  await expectError(await fetch(`${baseUrl}/sessions/missing/questions/q_01`), 404, 'SESSION_NOT_FOUND');
  assert.deepEqual(snapshot(), stored);

  const responses = [];
  const correctPositions = Array(4).fill(0);
  for (const [index, question] of candidate.questions.entries()) {
    assert.equal(session.status, 'AWAITING_ANSWER');
    assert.deepEqual({ ...session.currentQuestion, options: canonicalOptions(session.currentQuestion.options) }, {
      id: question.id, statement: question.statement, options: question.options.map(({ id, text }) => ({ id, text })),
    });
    assert.deepEqual(session.progress, {
      currentQuestion: index + 1, answeredQuestions: index, totalQuestions: candidate.questions.length,
    });
    const correctPosition = session.currentQuestion.options.findIndex(option => option.id === question.correctOptionId);
    assert.ok(correctPosition >= 0);
    correctPositions[correctPosition]++;
    const answerResult = await postAnswer(baseUrl, sessionId, { questionId: question.id, optionId: index % 2 ? 'B' : 'A' });
    assert.equal(answerResult.status, 200);
    const confirmed = await answerResult.json();
    assert.equal(confirmed.status, 'FEEDBACK_READY');
    const { answer, feedback } = confirmed;
    responses.push({ question: confirmed.currentQuestion, answer, feedback });
    stored = snapshot();

    const nextQuestion = candidate.questions[index + 1];
    if (nextQuestion) {
      await expectError(await advance({ questionId: nextQuestion.id }), 409, 'INVALID_SESSION_STATE');
      await expectError(await review(nextQuestion.id), 404, 'RESOURCE_NOT_FOUND');
    }
    const previous = candidate.questions[index - 1];
    if (previous) {
      await expectError(await advance({ questionId: previous.id }), 409, 'INVALID_SESSION_STATE');
      await expectError(await postAnswer(baseUrl, sessionId, { questionId: previous.id, optionId: 'D' }), 409, 'ANSWER_ALREADY_REGISTERED');
    }
    assert.deepEqual(snapshot(), stored);

    let advanced;
    if (index === 0) {
      const competing = await Promise.all([advance({ questionId: question.id }), advance({ questionId: question.id })]);
      assert.deepEqual(competing.map(response => response.status).sort(), [200, 409]);
      await expectError(competing.find(response => response.status === 409), 409, 'INVALID_SESSION_STATE');
      advanced = competing.find(response => response.status === 200);
    } else {
      advanced = await advance({ questionId: question.id });
    }
    assert.equal(advanced.status, 200);
    assert.equal(advanced.headers.get('cache-control'), 'no-store');
    session = await advanced.json();
    assert.deepEqual(session, await (await fetch(sessionUrl)).json());
    assert.equal(session.answer, null);
    assert.equal(session.feedback, null);
    assert.equal(session.error, null);
    const after = snapshot();
    assert.equal(after.version, stored.version + 1);
    assert.deepEqual(after.previousResponses, responses.map(({ answer, feedback }) => ({ answer, feedback })));
    await expectError(await advance({ questionId: question.id }), 409, 'INVALID_SESSION_STATE');
    const reviewed = await review(question.id);
    assert.equal(reviewed.status, 200);
    assert.equal(reviewed.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await reviewed.json(), responses[index]);
    assert.deepEqual(snapshot(), after);
  }

  assert.equal(session.status, 'COMPLETED');
  assert.deepEqual(correctPositions.sort(), [1, 1, 2, 2]);
  assert.equal(session.currentQuestion, null);
  assert.deepEqual(session.progress, { currentQuestion: null, answeredQuestions: responses.length, totalQuestions: responses.length });
  stored = snapshot();
  assert.equal(stored.currentQuestionIndex, null);
  assert.deepEqual(await (await review('q_01')).json(), responses[0]);
  await expectError(await review('q_unknown'), 404, 'RESOURCE_NOT_FOUND');
  await expectError(await advance({ questionId: 'q_01' }), 409, 'INVALID_SESSION_STATE');
  assert.deepEqual(snapshot(), stored);
  assert.deepEqual(calls, preparationCalls);
  if (experimental) assert.equal((await sessionEvidenceDirectories(sessionId)).length, 1);
}

test('HTTP answers, advance and review complete the approved session without additional LLM calls', context =>
  verifyCompleteInteraction(context, { THINKAGORA_EXPERIMENTAL_TUTOR_ONLY: 'false' }, false));

test('experimental HTTP session completes all six questions with no Evaluator or interaction calls', context =>
  verifyCompleteInteraction(context, { ...tutorOnlyEnv, ...captureEnv }, true));

test('production keeps the Evaluator active even with the experimental flag enabled', context =>
  verifyCompleteInteraction(context, { ...tutorOnlyEnv, ...captureEnv, NODE_ENV: 'production' }, false));

test('experimental preparation regenerates once and preserves structural guards and LLM limits', async (context) => {
  const candidate = makeSixQuestionCandidate();
  const invalidStructure = { ...candidate, questions: candidate.questions.slice(1) };
  for (const scenario of [
    { name: 'invalid schema then valid regeneration', outputs: [{}, candidate], calls: 2, status: 'AWAITING_ANSWER', capture: true },
    { name: 'second structurally invalid candidate', outputs: [invalidStructure, invalidStructure], calls: 2, status: 'ERROR', capture: true },
    { name: 'shared token budget blocks regeneration', outputs: [{}], maxTokens: '30', calls: 1, status: 'ERROR' },
    { name: 'regeneration inherits the shared deadline', outputs: [{}], timeout: '250', calls: 2, status: 'ERROR' },
  ]) {
    await context.test(scenario.name, async (subtest) => {
      const calls = [];
      let regenerationSignal;
      const provider = mockSessionLlm(({ agent, promptVersion, messages }, options) => {
        calls.push({ agent, promptVersion, messages });
        if (scenario.timeout && calls.length === 2) {
          assert.ok(options.timeoutMs <= Number(scenario.timeout));
          regenerationSignal = options.signal;
          return new Promise(() => {});
        }
        return { output: scenario.outputs[calls.length - 1], usage: { inputTokens: 10, outputTokens: 10 } };
      });
      const { baseUrl, preparation } = await startTestServer(subtest, builder => builder
        .overrideProvider(LLM_PROVIDER).useValue(provider)
        .overrideProvider(LlmConfig).useValue(new LlmConfig({
          ...mockEnv,
          LLM_EXECUTION_MAX_TOKENS: scenario.maxTokens ?? mockEnv.LLM_EXECUTION_MAX_TOKENS,
          LLM_EXECUTION_TIMEOUT_MS: scenario.timeout ?? '1000',
        })), { env: scenario.capture ? { ...tutorOnlyEnv, ...captureEnv } : tutorOnlyEnv });
      const response = await fetch(`${baseUrl}/sessions`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subjectId: 'sub_01', topicId: 'topic_01' }),
      });
      assert.equal(response.status, 202);
      const { sessionId } = await response.json();
      await preparation.waitForPreparation(sessionId);
      const session = await (await fetch(`${baseUrl}/sessions/${sessionId}`)).json();
      assert.equal(session.status, scenario.status);
      assert.deepEqual(calls.map(call => call.agent), Array(scenario.calls).fill('tutor'));
      assert.deepEqual(calls.map(call => call.promptVersion),
        ['TutorPrompt-v5', 'TutorCorrectionPrompt-v7'].slice(0, scenario.calls));
      if (scenario.status === 'AWAITING_ANSWER') {
        assert.deepEqual(session.scenario, basketballScenario);
        const context = new CatalogService().getPreparationContext('sub_01', 'topic_01');
        const source = context.academicContext.sources[0];
        for (const { messages: [system, user] } of calls) {
          assert.ok(user.content.includes(`<learning_objective>${context.learningObjective}</learning_objective>`));
          assert.ok(user.content.includes(`<source_id>variables-001</source_id><document_content>${source.content}</document_content>`));
          assert.match(user.content, /<phase>FUNDAMENTALS<\/phase>/);
          assert.match(user.content, /<narrative_theme>Básquet<\/narrative_theme>/);
          assert.ok(user.content.includes(`<title>${basketballScenario.title}</title>`));
          assert.ok(user.content.includes(`<description>${basketballScenario.description}</description>`));
          assert.match(user.content, /Usa este escenario obligatorio/);
          assert.match(user.content, /<question_count>6<\/question_count>/);
          assert.match(user.content, /<options_per_question>4<\/options_per_question>/);
          assert.match(system.content, /razonar sobre decisiones conceptuales/);
          assert.match(system.content, /Evita preguntas centradas en calcular/);
          assert.match(system.content, /un rol, una necesidad concreta y una situación significativa/);
          assert.match(system.content, /confusión conceptual razonable/);
        }
        assert.match(calls[1].messages[1].content, /<modo>FULL_REGENERATION<\/modo>/);
      }
      if (scenario.timeout) assert.equal(regenerationSignal.aborted, true);
      if (scenario.status === 'ERROR') {
        assert.equal(session.currentQuestion, null);
        assert.equal(session.scenario, null);
        assert.equal(session.error.code, 'LEARNING_PATH_GENERATION_FAILED');
      }
      if (scenario.capture) {
        const read = await readSessionEvidence(subtest, sessionId);
        const summary = await read('summary');
        assert.equal(summary.status, scenario.status === 'ERROR' ? 'ERROR' : 'EXPERIMENTAL');
        assert.equal(summary.evaluation, 'NOT_RUN');
        if (scenario.status === 'ERROR') {
          assert.equal(summary.published, null);
          assert.equal((await read('tutor-output')).revisions.length, 2);
        } else {
          const { attempts } = await read('execution-trace');
          assert.equal(attempts[0].outcome, 'INVALID_OUTPUT');
          assert.deepEqual(attempts[0].outputSkeleton, { type: 'object', unknownProperties: 0, fields: {} });
          assert.equal(attempts[1].outcome, 'OK');
        }
      }
    });
  }
});

test('Wired TutoringModule supports targeted correction, enforces 1-round limit, applies isolated feedback fallback and rejects unrecoverable or invalid reports', async (context) => {
  const candidate = makeSixQuestionCandidate();

  const makeFeedbackDefectReport = () => {
    const report = makePassingReport(candidate);
    report.feedbackChecks[0].criteria.indirectness = 0;
    report.issues.push({
      scope: 'FEEDBACK',
      questionId: 'q_01',
      optionId: 'B',
      criterion: 'indirectness',
      reason: 'Revela la respuesta.',
      correctionInstruction: 'Formular una pregunta socrática indirecta.',
    });
    return report;
  };

  // Case 1: Targeted correction allowed -> re-evaluated -> AWAITING_ANSWER in 4 calls.
  await context.test('targeted question correction preserves the correct position and publishes after reevaluation', async (subtest) => {
    const calls = [];
    let tutorCalls = 0;
    const questionReport = makePassingReport(candidate);
    questionReport.questionChecks[0].criteria.clarity = 0;
    questionReport.issues.push({
      scope: 'QUESTION', questionId: 'q_01', criterion: 'clarity',
      reason: 'El enunciado es ambiguo.', correctionInstruction: 'Precisar qué cambia en el marcador.',
    });
    const replacement = structuredClone(candidate.questions[0]);
    replacement.statement = '¿Qué valor cambia en el marcador al anotar una canasta?';


    const evalReports = [questionReport, makePassingReport(candidate)];
    questionReport.issues[0].reason = 'sk-ant-example-secret-for-test';
    const provider = mockSessionLlm(async (request) => {
      calls.push(request.agent);
      if (request.agent === 'tutor') {
        tutorCalls++;
        return {
          output: tutorCalls === 1
            ? candidate
            : {
              questionReplacements: [replacement],
            },
          usage: { inputTokens: 10, outputTokens: 10 },
        };
      }
      return { output: evalReports.shift(), usage: { inputTokens: 10, outputTokens: 10 } };
    });

    const { baseUrl, preparation } = await startTestServer(subtest, builder =>
      builder
        .overrideProvider(LLM_PROVIDER).useValue(provider)
        .overrideProvider(LlmConfig).useValue(new LlmConfig(mockEnv)), { env: captureEnv });

    const { sessionId } = await (await fetch(`${baseUrl}/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subjectId: 'sub_01', topicId: 'topic_01' }),
    })).json();
    await preparation.waitForPreparation(sessionId);

    const session = await (await fetch(`${baseUrl}/sessions/${sessionId}`)).json();
    assert.equal(session.status, 'AWAITING_ANSWER');
    assert.equal(session.currentQuestion.statement, replacement.statement);
    assert.deepEqual(calls, ['tutor', 'evaluator', 'tutor', 'evaluator']);
    const read = await readSessionEvidence(subtest, sessionId);
    const summary = await read('summary');
    const { revisions, correctionOutputs } = await read('tutor-output');
    const { reports, provenance } = await read('evaluator-output');
    const input = await read('input');
    assert.equal(summary.status, 'APPROVED');
    assert.equal(summary.rubricVersion, 'D11.5-v2');
    assert.deepEqual(input.sources.map(({ sourceId }) => sourceId), ['variables-001']);
    assert.deepEqual(Object.keys(input.sources[0]), ['sourceId', 'sha256']);
    assert.deepEqual(revisions.map(item => item.candidateRevision), [1, 2]);
    const correctPositions = revisions.map(({ candidate }) => {
      const question = candidate.questions[0];
      return question.options.findIndex(option => option.id === question.correctOptionId);
    });
    assert.equal(correctPositions[0], correctPositions[1]);
    assert.equal(correctionOutputs.length, 1);
    assert.equal(correctionOutputs[0].baseRevision, 1);
    assert.deepEqual(correctionOutputs[0].questionReplacements, [revisions[1].candidate.questions[0]]);
    assert.deepEqual((await read('evaluator-input')).revisions, [
      { mode: 'FULL', candidateRevision: 1, questionIds: candidate.questions.map(question => question.id), sha256: revisions[0].sha256 },
      { mode: 'LOCAL', candidateRevision: 2, questionIds: ['q_01'], sha256: revisions[1].sha256 },
    ]);
    assert.deepEqual(provenance[1].questions.map(({ questionId, revision }) => [questionId, revision]).sort(),
      candidate.questions.map((question, index) => [question.id, index === 0 ? 2 : 1]));
    const replacementDecision = (await read('backend-validation')).decisions.find(item => item.nextEvaluation === 'LOCAL');
    assert.deepEqual(replacementDecision.modifiedQuestionIds, ['q_01']);
    assert.ok(replacementDecision.questionHashes.slice(1).every(({ before, after }) => before === after));
    assert.deepEqual(reports.map(item => [item.candidateRevision, item.valid]), [[1, true], [2, true]]);
    assert.equal(reports[0].report.issues[0].reason, '[REDACTED]');
    assert.deepEqual(summary.published.candidate, revisions[1].candidate);
  });

  await context.test('failure to write local evidence preserves the published HTTP session', async (subtest) => {
    const warnings = [];
    const provider = mockSessionLlm(({ agent }) => ({
      output: agent === 'tutor' ? candidate : makePassingReport(candidate),
      usage: { inputTokens: 10, outputTokens: 10 },
    }));
    const { baseUrl, preparation } = await startTestServer(subtest, builder =>
      builder
        .overrideProvider(LLM_PROVIDER).useValue(provider)
        .overrideProvider(LlmConfig).useValue(new LlmConfig(mockEnv)), { env: captureEnv });
    subtest.mock.method(Logger.prototype, 'warn', event => warnings.push(event));
    const filesystem = require('node:fs/promises');
    const mkdir = filesystem.mkdir;
    subtest.mock.method(filesystem, 'mkdir', async (path, options) => {
      if (path === evidenceRoot) throw new Error('simulated write failure');
      return mkdir(path, options);
    });

    const { sessionId } = await (await fetch(`${baseUrl}/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subjectId: 'sub_01', topicId: 'topic_01' }),
    })).json();
    await preparation.waitForPreparation(sessionId);

    const session = await (await fetch(`${baseUrl}/sessions/${sessionId}`)).json();
    assert.equal(session.status, 'AWAITING_ANSWER');
    assert.ok(warnings.some(event => event.event === 'learning-path.artifact-write-failed' && event.sessionId === sessionId));
  });

  for (const mode of ['capture', 'normal', 'production', 'write-failure']) {
    await context.test(`invalid output evidence follows its local opt-in in ${mode}`, async subtest => {
      const responses = [];
      const warnings = [];
      const malformedTutor = { questions: [{ statement: 'Texto del Tutor recuperable.' }] };
      const provider = new MockLlmProvider(request => {
        responses.push(request.agent);
        let output;
        if (responses.length === 1) output = malformedTutor;
        else if (request.agent === 'tutor') output = tutorWire(candidate, true);
        else {
          output = compactReport(makePassingReport(candidate), requestedScope(request));
          if (mode !== 'write-failure') {
            output.feedbackChecks[0].verdict = 0;
            output.issues.push({
              scope: 'FEEDBACK', questionId: output.feedbackChecks[0].questionId, optionId: output.feedbackChecks[0].optionId,
              criterion: 'indirectness', reason: 'El mensaje repite la respuesta correcta.',
            });
          }
        }
        return { output, usage: { inputTokens: 10, outputTokens: 10 } };
      });
      const env = {
        ...captureEnv, NODE_ENV: mode === 'production' ? 'production' : 'development',
        THINKAGORA_CAPTURE_INVALID_LLM_OUTPUT: mode === 'normal' ? 'false' : 'true',
      };
      const { baseUrl, preparation } = await startTestServer(subtest, builder =>
        builder.overrideProvider(LLM_PROVIDER).useValue(provider)
          .overrideProvider(LlmConfig).useValue(new LlmConfig(mockEnv)), { env });
      subtest.mock.method(Logger.prototype, 'warn', event => warnings.push(event));
      if (mode === 'write-failure') {
        const fs = require('node:fs/promises');
        const writeFile = fs.writeFile;
        subtest.mock.method(fs, 'writeFile', async (path, ...args) => {
          if (String(path).endsWith('invalid-output-attempt-1.json')) throw new Error('Disk unavailable');
          return writeFile(path, ...args);
        });
      }

      const { sessionId } = await (await fetch(`${baseUrl}/sessions`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subjectId: 'sub_01', topicId: 'topic_01' }),
      })).json();
      await preparation.waitForPreparation(sessionId);
      const session = await (await fetch(`${baseUrl}/sessions/${sessionId}`)).json();
      assert.deepEqual(responses, ['tutor', 'tutor', 'evaluator']);
      assert.equal(session.status, mode === 'write-failure' ? 'AWAITING_ANSWER' : 'ERROR');
      assert.doesNotMatch(JSON.stringify(session), /Texto del Tutor|repite la respuesta/);
      if (mode === 'production') {
        assert.deepEqual(await sessionEvidenceDirectories(sessionId), []);
        return;
      }
      const read = await readSessionEvidence(subtest, sessionId, mode === 'capture' ? [1, 3] : []);
      const trace = await read('execution-trace');
      assert.doesNotMatch(JSON.stringify(trace), /Texto del Tutor|repite la respuesta/);
      if (mode === 'capture') {
        const tutor = await read('invalid-output-attempt-1');
        const evaluator = await read('invalid-output-attempt-3');
        assert.equal(tutor.agent, 'tutor');
        assert.equal(tutor.stage, 'generate');
        assert.equal(tutor.schemaVersion, 'TutorFixedCandidate-v1');
        assert.deepEqual(tutor.content, malformedTutor);
        assert.equal(evaluator.executionId, tutor.executionId);
        assert.equal(evaluator.agent, 'evaluator');
        assert.equal(evaluator.candidateRevision, 1);
        assert.equal(evaluator.content.issues[0].reason, 'El mensaje repite la respuesta correcta.');
        assert.ok(evaluator.failure.issues.some(issue => issue.path.at(-1) === 'correctionInstruction' && issue.missing));
      }
      if (mode === 'write-failure') {
        assert.ok(warnings.some(event => event.event === 'learning-path.artifact-write-failed'
          && event.sessionId === sessionId && event.invalidOutputAttempts?.includes(1)));
      }
    });
  }

  // Case 2: Invalid evaluator report rejected immediately in 2 calls -> ERROR (never AWAITING_ANSWER).
  await context.test('invalid evaluator report transitions session to ERROR without correction', async (subtest) => {
    const calls = [];
    const logs = [];
    const incompleteReport = makePassingReport(candidate);
    incompleteReport.questionChecks.pop();
    const provider = mockSessionLlm(async (request) => {
      calls.push(request.agent);
      return {
        output: request.agent === 'tutor' ? candidate : incompleteReport,
        usage: { inputTokens: 10, outputTokens: 10 },
      };
    });

    const { baseUrl, preparation } = await startTestServer(subtest, builder =>
      builder
        .overrideProvider(LLM_PROVIDER).useValue(provider)
        .overrideProvider(LlmConfig).useValue(new LlmConfig(mockEnv)));
    subtest.mock.method(Logger.prototype, 'log', entry => logs.push(entry));

    const { sessionId } = await (await fetch(`${baseUrl}/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subjectId: 'sub_01', topicId: 'topic_01' }),
    })).json();
    await preparation.waitForPreparation(sessionId);

    const session = await (await fetch(`${baseUrl}/sessions/${sessionId}`)).json();
    assert.equal(session.status, 'ERROR');
    assert.equal(session.currentQuestion, null);
    assert.equal(session.error.code, 'LEARNING_PATH_GENERATION_FAILED');
    assert.equal(session.error.retryable, true);
    assert.deepEqual(calls, ['tutor', 'evaluator']);
    const [generated, rejected] = logs.filter(entry => entry.event === 'llm.attempt');
    assert.equal(rejected.executionId, generated.executionId);
    assert.equal(rejected.attempt, 2);
    assert.equal(rejected.outcome, 'INVALID_OUTPUT');
    assert.deepEqual(rejected.failure, {
      stage: 'cross_checks', reason: 'INCONSISTENT_EVALUATION_REPORT',
      issues: [{ path: ['questionChecks'], code: 'custom' }],
    });
    assert.doesNotMatch(JSON.stringify(session), /executionId|cross_checks|questionChecks|INVALID_OUTPUT/);
  });

  await context.test('the evaluator inherits the remaining preparation deadline and cannot publish on timeout', async (subtest) => {
    let now = 0;
    subtest.mock.method(performance, 'now', () => now);
    const attempts = [];
    const provider = mockSessionLlm(({ agent }, { timeoutMs }) => {
      attempts.push({ agent, timeoutMs });
      if (agent === 'tutor') {
        now = 80;
        return { output: candidate, usage: { inputTokens: 10, outputTokens: 10 } };
      }
      now = 120;
      return new Promise(() => {});
    });
    const { baseUrl, preparation } = await startTestServer(subtest, builder =>
      builder
        .overrideProvider(LLM_PROVIDER).useValue(provider)
        .overrideProvider(LlmConfig).useValue(new LlmConfig({ ...mockEnv, LLM_EXECUTION_TIMEOUT_MS: '120' })));
    const response = await fetch(`${baseUrl}/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subjectId: 'sub_01', topicId: 'topic_01' }),
    });
    assert.equal(response.status, 202);
    const { sessionId } = await response.json();
    await preparation.waitForPreparation(sessionId);
    const session = await (await fetch(`${baseUrl}/sessions/${sessionId}`)).json();
    assert.deepEqual(attempts, [{ agent: 'tutor', timeoutMs: 120 }, { agent: 'evaluator', timeoutMs: 40 }]);
    assert.equal(session.status, 'ERROR');
    assert.equal(session.currentQuestion, null);
    assert.equal(session.error.code, 'LEARNING_PATH_GENERATION_FAILED');
  });

  // Case 3: Persistent question defect exceeds 1-round limit -> ERROR after 4 calls.
  await context.test('unrecoverable persistent question defect ends in ERROR after 1 correction round', async (subtest) => {
    const calls = [];
    let tutorCalls = 0;
    const makeQuestionDefectReport = () => {
      const report = makePassingReport(candidate);
      report.questionChecks[0].criteria.academicFidelity = 0;
      report.issues.push({
        scope: 'QUESTION',
        questionId: 'q_01',
        criterion: 'academicFidelity',
        reason: 'Contradice la fuente.',
        correctionInstruction: 'Reescribir q_01 fiel a la fuente.',
      });
      return report;
    };
    const provider = mockSessionLlm(async (request) => {
      calls.push(request.agent);
      if (request.agent === 'tutor') {
        tutorCalls++;
        return {
          output: tutorCalls === 1
            ? candidate
            : { questionReplacements: [{ ...candidate.questions[0], statement: '¿Qué cambia al actualizar la pizarra?' }] },
          usage: { inputTokens: 10, outputTokens: 10 },
        };
      }
      return { output: makeQuestionDefectReport(), usage: { inputTokens: 10, outputTokens: 10 } };
    });

    const { baseUrl, preparation } = await startTestServer(subtest, builder =>
      builder
        .overrideProvider(LLM_PROVIDER).useValue(provider)
        .overrideProvider(LlmConfig).useValue(new LlmConfig(mockEnv)), { env: captureEnv });

    const { sessionId } = await (await fetch(`${baseUrl}/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subjectId: 'sub_01', topicId: 'topic_01' }),
    })).json();
    await preparation.waitForPreparation(sessionId);

    const session = await (await fetch(`${baseUrl}/sessions/${sessionId}`)).json();
    assert.equal(session.status, 'ERROR');
    assert.equal(session.scenario, null);
    assert.equal(session.currentQuestion, null);
    assert.equal(session.error.retryable, true);
    assert.deepEqual(calls, ['tutor', 'evaluator', 'tutor', 'evaluator']);
    const read = await readSessionEvidence(subtest, sessionId);
    const summary = await read('summary');
    assert.equal(summary.status, 'ERROR');
    assert.equal(summary.error.code, 'PERSISTENT_DEFECTS');
    assert.equal(summary.published, null);
    assert.equal((await read('evaluator-output')).reports.length, 2);
    assert.equal((await read('execution-trace')).attempts.length, 4);
    const terminal = (await read('backend-validation')).decisions.at(-1);
    assert.equal(terminal.decision, 'REJECT');
    assert.equal(terminal.failedCriteria.QUESTION.academicFidelity, 1);
  });

  // Case 4: An isolated initial feedback defect publishes with deterministic fallback.
  await context.test('one initial feedback defect publishes with fallback in two calls', async (subtest) => {
    const calls = [];
    const provider = mockSessionLlm(async (request) => {
      calls.push(request.agent);
      return {
        output: request.agent === 'tutor' ? candidate : makeFeedbackDefectReport(),
        usage: { inputTokens: 10, outputTokens: 10 },
      };
    });

    const { baseUrl, preparation, moduleRef } = await startTestServer(subtest, builder =>
      builder
        .overrideProvider(LLM_PROVIDER).useValue(provider)
        .overrideProvider(LlmConfig).useValue(new LlmConfig(mockEnv)));

    const { sessionId } = await (await fetch(`${baseUrl}/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subjectId: 'sub_01', topicId: 'topic_01' }),
    })).json();
    await preparation.waitForPreparation(sessionId);

    const sessionDto = await (await fetch(`${baseUrl}/sessions/${sessionId}`)).json();
    assert.equal(sessionDto.status, 'AWAITING_ANSWER');
    assert.deepEqual(calls, ['tutor', 'evaluator']);

    const stored = moduleRef.get(SESSION_REPOSITORY).findById(sessionId);
    assert.equal(stored.learningPath.questions[0].options.find(option => option.id === 'B').feedback.type, 'FALLBACK');
    assert.equal(stored.learningPath.questions[0].options.find(option => option.id === 'B').feedback.text, DETERMINISTIC_FALLBACK_FEEDBACK);
    assert.equal(stored.learningPath.questions[0].options.find(option => option.id === 'C').feedback.type, 'SOCRATIC');

    const response = await postAnswer(baseUrl, sessionId, { questionId: 'q_01', optionId: 'B' });
    assert.equal(response.status, 200);
    const confirmed = await response.json();
    assert.equal(confirmed.status, 'FEEDBACK_READY');
    assert.deepEqual(confirmed.answer, { questionId: 'q_01', selectedOptionId: 'B', isCorrect: false });
    assert.deepEqual(confirmed.feedback, { type: 'FALLBACK', text: DETERMINISTIC_FALLBACK_FEEDBACK });
    assert.deepEqual(calls, ['tutor', 'evaluator']);
  });

  // Case 5: Missing LLM configuration in default AppModule -> non-retryable ERROR (never ready).
  await context.test('missing LLM configuration transitions session to non-retryable ERROR', async (subtest) => {
    const unconfigured = await startTestServer(subtest);
    const { sessionId } = await (await fetch(`${unconfigured.baseUrl}/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subjectId: 'sub_01', topicId: 'topic_01' }),
    })).json();
    await unconfigured.preparation.waitForPreparation(sessionId);

    const errorRes = await fetch(`${unconfigured.baseUrl}/sessions/${sessionId}`);
    assert.equal(errorRes.status, 200);
    assert.deepEqual(await errorRes.json(), {
      sessionId,
      subjectId: 'sub_01',
      topicId: 'topic_01',
      phase: 'FUNDAMENTALS',
      scenario: null,
      progress: null,
      currentQuestion: null,
      answer: null,
      feedback: null,
      error: {
        code: 'LEARNING_PATH_GENERATION_FAILED',
        message: 'No fue posible preparar la sesión.',
        retryable: false,
        operation: 'GENERATE_LEARNING_PATH',
      },
      status: 'ERROR',
    });
  });
});

test('HTTP server handles CORS preflight, unsupported methods and unknown routes cleanly', async (context) => {
  const { baseUrl } = await startTestServer(context);

  const preflight = await fetch(`${baseUrl}/sessions`, { method: 'OPTIONS' });
  assert.equal(preflight.status, 204);
  assert.ok(preflight.headers.get('access-control-allow-methods').includes('POST'));

  const wrongMethod = await fetch(`${baseUrl}/subjects`, { method: 'POST' });
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.headers.get('allow'), 'GET');

  const notFound = await fetch(`${baseUrl}/unknown-route`);
  assert.equal(notFound.status, 404);
  assert.equal((await notFound.json()).code, 'RESOURCE_NOT_FOUND');
});
