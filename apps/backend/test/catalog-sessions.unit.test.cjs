require('reflect-metadata');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { CatalogService } = require('../dist/catalog/catalog.service.js');
const { toApprovedLearningPath } = require('../dist/sessions/domain/learning-path.types.js');
const { StudySession } = require('../dist/sessions/domain/study-session.js');
const { SessionMapper } = require('../dist/sessions/mappers/session.mapper.js');
const { InMemorySessionRepository } = require('../dist/sessions/repositories/in-memory-session.repository.js');

function makeCandidate(questionCount = 6, optionsPerQuestion = 4) {
  const optionIds = ['A', 'B', 'C', 'D'].slice(0, optionsPerQuestion);
  return {
    conceptualPlan: {
      prioritizationRationale: 'Prioriza almacenamiento y reasignación de variables.',
      concepts: [{ id: 'c1', concept: 'Variable', objective: 'Identificar nombre y valor' }],
    },
    narrativeContext: {
      title: 'El marcador del partido',
      description: 'Eres el encargado de actualizar los goles en el marcador.',
      mappings: [{ academicConcept: 'Variable', narrativeElement: 'Casilla del marcador' }],
      limitations: ['No cubre tipos de datos compuestos.'],
    },
    questions: Array.from({ length: questionCount }, (_, index) => ({
      id: `q_0${index + 1}`,
      conceptIds: ['c1'],
      statement: `Pregunta reflexiva ${index + 1} sobre el marcador.`,
      options: optionIds.map(optionId => (optionId === 'A'
        ? { id: optionId, text: `Opción correcta ${index + 1}` }
        : {
          id: optionId,
          text: `Distractor ${optionId} de pregunta ${index + 1}`,
          possibleMisconception: `Confusión ${optionId}`,
          feedback: `¿Qué ocurre en el marcador si eliges ${optionId}?`,
        })),
      correctOptionId: 'A',
      academicJustification: 'Justificación privada respaldada por variables-001.',
      sourceIds: ['variables-001'],
    })),
  };
}

test('CatalogService lists four topics for Programación and only Variables has preparation material', () => {
  const catalog = new CatalogService();

  assert.deepEqual(catalog.getSubjects(), [{ id: 'sub_01', name: 'Programación' }]);
  const topicIds = catalog.getTopics('sub_01').map(topic => topic.id);
  assert.deepEqual(topicIds, ['topic_01', 'topic_02', 'topic_03', 'topic_04']);
  assert.equal(catalog.getTopics('sub_unknown'), null);

  const context = catalog.getAcademicContext('sub_01', 'topic_01');
  assert.ok(context);
  assert.equal(context.sources.length, 1);
  assert.equal(context.sources[0].sourceId, 'variables-001');
  assert.match(context.sources[0].content, /^# Fundamentos de las variables en programación/);
  assert.match(context.sources[0].content, /## 6\. Estado del programa e independencia de los datos/);

  // Returned context must be isolated from internal catalog state.
  context.sources[0].content = 'mutated';
  assert.match(
    catalog.getAcademicContext('sub_01', 'topic_01').sources[0].content,
    /^# Fundamentos de las variables en programación/,
  );

  const prep = catalog.getPreparationContext('sub_01', 'topic_01');
  assert.equal(prep.learningObjective,
    'Comprender el propósito de las variables y distinguir cómo representan, almacenan y actualizan información, considerando el identificador, el valor, el tipo de dato, la asignación y el estado del programa mediante situaciones de razonamiento conceptual.');
  assert.equal(prep.questionCount, 6);
  assert.equal(prep.optionsPerQuestion, 4);
  assert.equal(prep.narrativeTheme, 'Básquet');
  assert.equal(prep.predefinedNarrative.title, 'El marcador de un partido de básquet');
  for (const topicId of ['topic_02', 'topic_03', 'topic_04']) {
    assert.equal(catalog.hasTopic(topicId), true);
    assert.equal(catalog.getAcademicContext('sub_01', topicId), null);
    assert.equal(catalog.getPreparationContext('sub_01', topicId), null);
  }
  assert.equal(catalog.getPreparationContext('sub_01', 'topic_unknown'), null);
});

test('StudySession enforces operation identity and InMemorySessionRepository enforces optimistic concurrency', () => {
  const repo = new InMemorySessionRepository();
  const created = StudySession.createPreparing({
    id: 'ses_test_01',
    subjectId: 'sub_01',
    topicId: 'topic_01',
    operationId: 'op_1',
    startedAt: '2026-12-14T00:00:00.000Z',
  });
  repo.create(created);

  const loadedA = repo.findById('ses_test_01');
  const loadedB = repo.findById('ses_test_01');
  assert.equal(loadedA.version, 1);

  const approvedPath = toApprovedLearningPath(makeCandidate(), []);
  // Obsolete operationId must be discarded.
  assert.equal(loadedA.approveLearningPath('op_obsolete', approvedPath), false);
  assert.equal(loadedA.status, 'PREPARING');

  // Valid operationId transitions PREPARING -> AWAITING_ANSWER.
  assert.equal(loadedA.approveLearningPath('op_1', approvedPath), true);
  assert.equal(repo.update(loadedA, 1), true);

  // Stale writer with version 1 must be rejected atomically.
  assert.equal(loadedB.failPreparation('op_1', true), true);
  assert.equal(repo.update(loadedB, 1), false);

  const finalSession = repo.findById('ses_test_01');
  assert.equal(finalSession.status, 'AWAITING_ANSWER');
  assert.equal(finalSession.version, 2);
});

test('StudySession completes a one-question path and keeps the final confirmed response', () => {
  const session = StudySession.createPreparing({
    id: 'ses_single', subjectId: 'sub_01', topicId: 'topic_01', operationId: 'op_1',
    startedAt: '2026-12-14T00:00:00.000Z',
  });
  assert.equal(session.approveLearningPath('op_1', toApprovedLearningPath(makeCandidate(1), [])), true);
  assert.equal(session.submitAnswer('q_01', 'B'), 'RECORDED');
  const confirmed = session.getConfirmedResponse('q_01');
  const broken = StudySession.fromSnapshot({ ...session.snapshot(), currentFeedback: null });
  assert.equal(broken.advance('q_01'), 'INCONSISTENT_SESSION');
  assert.equal(broken.status, 'ERROR');
  assert.equal(broken.currentQuestionIndex, 0);
  assert.deepEqual(broken.currentAnswer, confirmed.answer);
  assert.equal(broken.error.retryable, false);
  assert.equal(broken.error.operation, null);

  assert.equal(session.advance('q_01'), 'ADVANCED');
  assert.equal(session.status, 'COMPLETED');
  assert.equal(session.currentQuestionIndex, null);
  assert.deepEqual(session.getConfirmedResponse('q_01'), confirmed);
  assert.deepEqual(SessionMapper.toDto(session).progress, {
    currentQuestion: null, answeredQuestions: 1, totalQuestions: 1,
  });
  assert.equal(session.advance('q_01'), 'INVALID_SESSION_STATE');
});

test('SessionMapper projects AWAITING_ANSWER without leaking solutions, justifications, feedback or future questions', () => {
  const session = StudySession.createPreparing({
    id: 'ses_mapper_01',
    subjectId: 'sub_01',
    topicId: 'topic_01',
    operationId: 'op_1',
    startedAt: '2026-12-14T00:00:00.000Z',
  });
  const preparingDto = SessionMapper.toDto(session);
  assert.deepEqual(preparingDto, {
    sessionId: 'ses_mapper_01',
    subjectId: 'sub_01',
    topicId: 'topic_01',
    phase: 'FUNDAMENTALS',
    scenario: null,
    progress: null,
    currentQuestion: null,
    answer: null,
    feedback: null,
    error: null,
    status: 'PREPARING',
  });

  const approvedPath = toApprovedLearningPath(makeCandidate(6, 4), [
    { scope: 'FEEDBACK', questionId: 'q_01', optionId: 'B' },
  ]);
  assert.equal(approvedPath.questions[0].options[1].feedback.type, 'FALLBACK');
  assert.equal(approvedPath.questions[0].options[2].feedback.type, 'SOCRATIC');

  assert.equal(session.approveLearningPath('op_1', approvedPath), true);
  const awaitingDto = SessionMapper.toDto(session);

  assert.equal(awaitingDto.status, 'AWAITING_ANSWER');
  assert.deepEqual(awaitingDto.scenario, {
    title: 'El marcador del partido',
    description: 'Eres el encargado de actualizar los goles en el marcador.',
  });
  assert.deepEqual(awaitingDto.progress, {
    currentQuestion: 1,
    answeredQuestions: 0,
    totalQuestions: 6,
  });
  assert.equal(awaitingDto.currentQuestion.id, 'q_01');
  assert.equal(awaitingDto.currentQuestion.options.length, 4);
  for (const option of awaitingDto.currentQuestion.options) {
    assert.deepEqual(Object.keys(option).sort(), ['id', 'text']);
  }

  const serialized = JSON.stringify(awaitingDto);
  assert.doesNotMatch(serialized, /correctOptionId|academicJustification|possibleMisconception|Justificación privada|q_02|op_1/);
});
