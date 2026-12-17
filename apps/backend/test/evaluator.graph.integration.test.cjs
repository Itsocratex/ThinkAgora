require('reflect-metadata');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { compactReport, evaluatorWire, requestedScope } = require('../test-support/evaluation-wire.cjs');
const { tutorWire } = require('../test-support/tutor-wire.cjs');
const { Logger } = require('@nestjs/common');
const { Test } = require('@nestjs/testing');
const { MockLlmProvider } = require('../dist/llm/adapters/mock-llm.provider.js');
const { LlmConfig } = require('../dist/llm/config/llm.config.js');
const { LlmService } = require('../dist/llm/llm.service.js');
const { EvaluatorAgent } = require('../dist/tutoring/agents/evaluator/evaluator.agent.js');
const { TutorAgent } = require('../dist/tutoring/agents/tutor/tutor.agent.js');
const { LEARNING_PATH_COLLABORATORS } = require('../dist/tutoring/graphs/learning-path/learning-path.collaborators.js');
const { RUBRIC_VERSION } = require('../dist/tutoring/graphs/learning-path/learning-path.contracts.js');
const { LearningPathGraph } = require('../dist/tutoring/graphs/learning-path/learning-path.graph.js');
const { TutoringModule } = require('../dist/tutoring/tutoring.module.js');
const { LearningPathValidator } = require('../dist/tutoring/validators/learning-path.validator.js');
const { validateEvaluationReport } = require('../dist/tutoring/validators/evaluation-report.validator.js');

const validator = new LearningPathValidator();
const canonicalOptions = question => ({ ...question, options: [...question.options].sort((a, b) => a.id.localeCompare(b.id)) });

const input = {
  subject: 'Introducción a la programación',
  topic: 'Variables',
  phase: 'FUNDAMENTALS',
  learningObjective: 'Comprender cómo se almacenan y reasignan valores en variables.',
  academicContext: {
    sources: [{ sourceId: 'v1', content: 'Una variable asocia un identificador a un valor reasignable.' }],
  },
  narrativeTheme: 'Fútbol',
  questionCount: 2,
  optionsPerQuestion: 3,
};

function makeCandidate(feedbackB = '¿Qué parte del marcador cambia tras el gol?') {
  return {
    conceptualPlan: {
      prioritizationRationale: 'Prioriza almacenamiento y reasignación según la fuente.',
      concepts: [{ id: 'c1', concept: 'Variable', objective: 'Distinguir identificador y valor' }],
    },
    narrativeContext: {
      title: 'Marcador del partido',
      description: 'El tablero registra los goles anotados.',
      mappings: [{ academicConcept: 'Variable', narrativeElement: 'Casilla del marcador' }],
      limitations: ['No representa tipos de datos.'],
    },
    questions: [
      {
        id: 'q1',
        conceptIds: ['c1'],
        statement: 'Si el marcador pasa de 1 a 2, ¿qué cambió?',
        options: [
          { id: 'A', text: 'El valor guardado en la casilla.' },
          {
            id: 'B', text: 'El identificador de la casilla.',
            possibleMisconception: 'Confunde identificador con valor.',
            feedback: feedbackB,
          },
          {
            id: 'C', text: 'El deporte del encuentro.',
            possibleMisconception: 'Confunde contexto con dato.',
            feedback: '¿Anotar un gol cambia el deporte o solo el número en el tablero?',
          },
        ],
        correctOptionId: 'A',
        academicJustification: 'La reasignación cambia el valor manteniendo el identificador.',
        sourceIds: ['v1'],
      },
      {
        id: 'q2',
        conceptIds: ['c1'],
        statement: 'Al asignar un nuevo valor a una variable existente, ¿qué ocurre con el anterior?',
        options: [
          { id: 'A', text: 'Es reemplazado por el nuevo valor.' },
          {
            id: 'B', text: 'Quedan ambos guardados en la misma casilla.',
            possibleMisconception: 'Confunde una variable escalar con una colección.',
            feedback: '¿Cuántos valores simultáneos muestra una casilla del marcador?',
          },
          {
            id: 'C', text: 'Se borra la variable del programa.',
            possibleMisconception: 'Confunde reasignar con eliminar.',
            feedback: '¿La casilla desaparece o sigue disponible con el nuevo valor?',
          },
        ],
        correctOptionId: 'A',
        academicJustification: 'Una variable conserva únicamente el último valor asignado.',
        sourceIds: ['v1'],
      },
    ],
  };
}

function makeReport(defect = null) {
  const qCriteria = () => ({
    academicFidelity: 1, conceptualAlignment: 1, reflection: 1, clarity: 1,
    uniqueCorrectAnswer: 1, distractorQuality: 1, indirectness: 1, narrativeConsistency: 1,
  });
  const fCriteria = () => ({
    relevance: 1, academicFidelity: 1, indirectness: 1, usefulness: 1, clarity: 1, diagnosticPrudence: 1,
  });
  const report = {
    rubricVersion: RUBRIC_VERSION,
    questionChecks: [
      { questionId: 'q1', criteria: qCriteria() },
      { questionId: 'q2', criteria: qCriteria() },
    ],
    feedbackChecks: [
      { questionId: 'q1', optionId: 'B', criteria: fCriteria() },
      { questionId: 'q1', optionId: 'C', criteria: fCriteria() },
      { questionId: 'q2', optionId: 'B', criteria: fCriteria() },
      { questionId: 'q2', optionId: 'C', criteria: fCriteria() },
    ],
    globalChecks: { coverage: 1, progression: 1, coherence: 1 },
    issues: [],
    suggestions: ['La redacción puede ser aún más concisa.'],
  };
  if (['feedback', 'mixed', 'global-and-feedback'].includes(defect)) {
    report.feedbackChecks[0].criteria.indirectness = 0;
    report.issues.push({
      scope: 'FEEDBACK', questionId: 'q1', optionId: 'B', criterion: 'indirectness',
      reason: 'El feedback revela directamente la respuesta correcta.',
      correctionInstruction: 'Sustituirlo por una pregunta indirecta sobre identificador y valor.',
    });
  }
  if (defect === 'question' || defect === 'mixed') {
    report.questionChecks[0].criteria.narrativeConsistency = 0;
    report.issues.push({
      scope: 'QUESTION', questionId: 'q1', criterion: 'narrativeConsistency',
      reason: 'La analogía distorsiona el concepto de variable.',
      correctionInstruction: 'Ajustar la pregunta para mantener correspondencia fiel con la fuente.',
    });
  }
  if (defect === 'global' || defect === 'global-and-feedback') {
    report.globalChecks.coverage = 0;
    report.issues.push({
      scope: 'GLOBAL', criterion: 'coverage',
      reason: 'El recorrido omite la reasignación explícita.',
      correctionInstruction: 'Regenerar el recorrido cubriendo almacenamiento y reasignación.',
    });
  }
  return report;
}

const mockEnv = {
  LLM_TUTOR_MODEL: 'claude-tutor-fixture',
  LLM_TUTOR_MAX_OUTPUT_TOKENS: '20',
  LLM_TUTOR_TIMEOUT_MS: '500',
  LLM_EVALUATOR_MODEL: 'claude-evaluator-fixture',
  LLM_EVALUATOR_MAX_OUTPUT_TOKENS: '20',
  LLM_EVALUATOR_TIMEOUT_MS: '500',
  LLM_EXECUTION_MAX_TOKENS: '1000',
};

async function createIntegratedGraph(context, respond, options = {}) {
  context.mock.method(Logger.prototype, 'log', entry => options.onLog?.(entry));
  const calls = [];
  const events = [];

  const provider = new MockLlmProvider(async (request, callOptions) => {
    calls.push({ agent: request.agent, promptVersion: request.promptVersion, userMessage: request.messages[1].content });
    const output = await respond({ request, callOptions, callNumber: calls.length });
    return { output: request.agent === 'tutor' ? tutorWire(output) : evaluatorWire(output, requestedScope(request)), usage: { inputTokens: 10, outputTokens: 10 } };
  });
  const llm = new LlmService(provider, new LlmConfig({ ...mockEnv, ...options.env }));
  const tutor = new TutorAgent(llm);
  const evaluator = options.evaluatorOverride ?? new EvaluatorAgent(llm);

  const collaborators = {
    tutor,
    evaluator,
    validation: {
      validateCandidate(_learningPathInput, candidate) {
        events.push('validateCandidate');
        if (options.rejectFirstStructure && candidate.questions[0].options.find(option => option.id === 'B').feedback === 'INVALID_STRUCTURE') {
          return { valid: false, diagnostics: ['Estructura inválida inicial'] };
        }
        return validator.validateCandidate(_learningPathInput, candidate);
      },
      validateReport(learningPathInput, candidate, report, scope) {
        events.push('validateReport');
        return validateEvaluationReport(learningPathInput, candidate, report, scope);
      },
      planCorrection(learningPathInput, candidate, evidence) {
        events.push('planCorrection');
        const plan = validator.planCorrection(learningPathInput, candidate, evidence);
        if (plan?.mode === 'TARGETED') options.onPlannedTargets?.(plan.authorizedQuestionIds);
        return plan;
      },
      applyCorrection(correction, replacements) {
        events.push('applyCorrection');
        return validator.applyCorrection(correction, replacements);
      },
      applyFallback(_learningPathInput, _candidate, issues) {
        events.push('applyFallback');
        const seen = new Set();
        const replacements = [];
        for (const { questionId, optionId } of issues) {
          const key = JSON.stringify([questionId, optionId]);
          if (seen.has(key)) continue;
          seen.add(key);
          replacements.push({
            questionId, optionId, feedback: 'Revisa qué cambia y qué permanece en el ejemplo.',
          });
        }
        return replacements;
      },
    },
  };

  const module = await Test.createTestingModule({ imports: [TutoringModule] })
    .overrideProvider(LlmService).useValue(llm)
    .overrideProvider(LEARNING_PATH_COLLABORATORS).useValue(collaborators)
    .compile();
  context.after(() => module.close());

  return {
    module,
    graph: module.get(LearningPathGraph),
    evaluator: module.get(EvaluatorAgent),
    tutor: module.get(TutorAgent),
    calls,
    events,
  };
}

test('Nest TutoringModule approves a valid candidate with a compact report in 2 shared-budget calls', async (context) => {
  const candidate = makeCandidate();
  const logs = [];
  const { graph, evaluator, tutor, calls, events } = await createIntegratedGraph(context, ({ request }) =>
    request.agent === 'tutor' ? candidate : makeReport(), { onLog: entry => logs.push(entry) });

  assert.ok(evaluator instanceof EvaluatorAgent);
  assert.ok(tutor instanceof TutorAgent);

  const result = await graph.execute(input);
  assert.equal(result.status, 'APPROVED');
  assert.deepEqual(result.fallbackTargets, []);
  assert.deepEqual(result.learningPath.questions.map(canonicalOptions), candidate.questions);
  assert.deepEqual(calls.map(c => c.agent), ['tutor', 'evaluator']);
  assert.deepEqual(events, ['validateCandidate', 'validateReport']);
  assert.ok(calls[1].userMessage.includes(input.academicContext.sources[0].content));
  const logged = logs.find(entry => entry.event === 'learning-path.evaluation-decision');
  assert.deepEqual([logged.decision, logged.code, logged.reason], ['APPROVE', 'APPROVED', 'ALL_CRITERIA_PASS']);
  assert.deepEqual(logged.failedCriteria, { QUESTION: {}, FEEDBACK: {}, GLOBAL: {} });
  assert.doesNotMatch(JSON.stringify(logged), /redacción puede ser/);
});

test('Question and feedback defects trigger targeted correction and localized reevaluation', async (context) => {
  const initial = makeCandidate('El valor de la casilla es lo que cambia.');
  const fixedFeedback = '¿Qué elemento conserva su etiqueta cuando cambia el marcador?';
  const evalOutputs = [makeReport('mixed'), makeReport()];
  const logs = [];
  let tutorCalls = 0;

  const { graph, calls, events } = await createIntegratedGraph(context, ({ request }) => {
    if (request.agent === 'tutor') {
      tutorCalls++;
      return tutorCalls === 1
        ? initial
        : { questionReplacements: [makeCandidate(fixedFeedback).questions[0]] };
    }
    return evalOutputs.shift();
  }, { onLog: entry => logs.push(entry) });

  const result = await graph.execute(input);
  assert.equal(result.status, 'APPROVED');
  assert.equal(result.learningPath.questions[0].options.find(option => option.id === 'B').feedback, fixedFeedback);
  assert.deepEqual(canonicalOptions(result.learningPath.questions[1]), initial.questions[1]);
  assert.deepEqual(result.fallbackTargets, []);
  assert.deepEqual(calls.map(c => c.agent), ['tutor', 'evaluator', 'tutor', 'evaluator']);
  assert.deepEqual(events, ['validateCandidate', 'validateReport', 'planCorrection', 'applyCorrection', 'validateCandidate', 'validateReport']);
  assert.ok(calls[3].userMessage.includes(fixedFeedback));
  assert.deepEqual(requestedScope({ messages: [null, { content: calls[3].userMessage }] }),
    { mode: 'LOCAL', candidateRevision: 2, questionIds: ['q1'] });
  assert.doesNotMatch(calls[2].userMessage, /"id":"q2"/);
  assert.doesNotMatch(calls[3].userMessage, /Confunde reasignar con eliminar/);
  const [initialDecision, finalDecision] = logs.filter(entry => entry.event === 'learning-path.evaluation-decision');
  assert.deepEqual([initialDecision.evaluation, initialDecision.decision, initialDecision.code, initialDecision.reason],
    ['initial', 'CORRECT', 'CORRECTION_REQUIRED', 'TARGETED']);
  assert.deepEqual(initialDecision.failedCriteria, { QUESTION: { narrativeConsistency: 1 }, FEEDBACK: { indirectness: 1 }, GLOBAL: {} });
  assert.deepEqual([finalDecision.evaluation, finalDecision.decision, finalDecision.correctionRounds],
    ['reevaluation', 'APPROVE', 1]);
  assert.equal(initialDecision.executionId, finalDecision.executionId);
  assert.equal(finalDecision.candidateRevision, initialDecision.candidateRevision + 1);
  assert.doesNotMatch(JSON.stringify(initialDecision), /La analogía distorsiona|Ajustar la pregunta/);
});

test('Persistent QUESTION or GLOBAL defects terminate in PERSISTENT_DEFECTS after 1 correction round and 4 calls', async (context) => {
  for (const defect of ['mixed', 'global-and-feedback']) {
    await context.test(defect, async (subtest) => {
      const logs = [];
      let tutorCalls = 0;
      const { graph, calls, events } = await createIntegratedGraph(subtest, ({ request }) => {
        if (request.agent === 'tutor') {
          tutorCalls++;
          if (tutorCalls === 2 && defect === 'mixed') {
            return { questionReplacements: [{ ...makeCandidate().questions[0], statement: '¿Qué cambia tras reasignar?' }] };
          }
          return makeCandidate();
        }
        return makeReport(defect);
      }, { onLog: entry => logs.push(entry) });

      assert.deepEqual(await graph.execute(input), { status: 'ERROR', error: { code: 'PERSISTENT_DEFECTS' } });
      assert.deepEqual(calls.map(c => c.agent), ['tutor', 'evaluator', 'tutor', 'evaluator']);
      assert.ok(!events.includes('applyFallback'));
      const logged = logs.filter(entry => entry.event === 'learning-path.evaluation-decision').at(-1);
      assert.deepEqual([logged.evaluation, logged.decision, logged.code, logged.affectedDistractors],
        ['reevaluation', 'REJECT', 'PERSISTENT_DEFECTS', 1]);
      assert.deepEqual(logged.failedCriteria, {
        QUESTION: defect === 'mixed' ? { narrativeConsistency: 1 } : {},
        FEEDBACK: { indirectness: 1 },
        GLOBAL: defect === 'global-and-feedback' ? { coverage: 1 } : {},
      });
    });
  }
});

test('two initial distractors require reevaluation before fallback, even in the same question', async (context) => {
  const initial = makeCandidate('Respuesta revelada.');
  const fixedFeedback = '¿Qué dato conserva su nombre tras el cambio?';
  const originalReport = makeReport('feedback');
  const secondDistractorIssue = { ...originalReport.issues[0], optionId: 'C' };
  originalReport.feedbackChecks[1].criteria.indirectness = 0;
  originalReport.issues.push(secondDistractorIssue);
  const reevaluation = makeReport();
  reevaluation.feedbackChecks[1].criteria.indirectness = 0;
  reevaluation.issues.push(secondDistractorIssue);
  let tutorCalls = 0;
  const reports = [originalReport, reevaluation];
  const { graph, calls, events } = await createIntegratedGraph(context, ({ request }) => {
    if (request.agent === 'tutor') {
      tutorCalls++;
      return tutorCalls === 1
        ? initial
        : { questionReplacements: [makeCandidate(fixedFeedback).questions[0]] };
    }
    return reports.shift();
  });

  const result = await graph.execute(input);
  assert.equal(result.status, 'APPROVED');
  assert.deepEqual(result.fallbackTargets, [{ scope: 'FEEDBACK', questionId: 'q1', optionId: 'C' }]);
  assert.equal(result.learningPath.questions[0].options.find(option => option.id === 'B').feedback, fixedFeedback);
  assert.equal(result.learningPath.questions[0].options.find(option => option.id === 'C').feedback, 'Revisa qué cambia y qué permanece en el ejemplo.');
  assert.deepEqual(calls.map(c => c.agent), ['tutor', 'evaluator', 'tutor', 'evaluator']);
  assert.equal(events.at(-1), 'applyFallback');
});

test('Incomplete or invalid Evaluator LLM output ends in INVALID_REPORT without retry, correction or fallback', async (context) => {
  const incomplete = makeReport();
  incomplete.feedbackChecks.pop();

  const { graph, calls, events } = await createIntegratedGraph(context, ({ request }) =>
    request.agent === 'tutor' ? makeCandidate() : incomplete);

  assert.deepEqual(await graph.execute(input), {
    status: 'ERROR',
    error: { code: 'INVALID_REPORT', llmCode: 'INVALID_OUTPUT' },
  });
  assert.deepEqual(calls.map(c => c.agent), ['tutor', 'evaluator']);
  assert.deepEqual(events, ['validateCandidate']);
});

test('Graph validateReport rejects an incomplete report even if a collaborator bypasses EvaluatorAgent', async (context) => {
  const incomplete = makeReport();
  incomplete.questionChecks.pop();

  const { graph, events } = await createIntegratedGraph(
    context,
    () => makeCandidate(),
    { evaluatorOverride: { evaluate: async (_input, _candidate, _budget, scope) => compactReport(incomplete, scope) } },
  );

  assert.deepEqual(await graph.execute(input), { status: 'ERROR', error: { code: 'INVALID_REPORT' } });
  assert.deepEqual(events, ['validateCandidate', 'validateReport']);
});

test('Reevaluation failure after correction never reuses the prior candidate report to authorize fallback', async (context) => {
  let tutorCalls = 0;
  let evaluatorCalls = 0;
  const brokenSecondReport = makeReport('feedback');
  brokenSecondReport.feedbackChecks.shift();

  const { graph, calls, events } = await createIntegratedGraph(context, ({ request }) => {
    if (request.agent === 'tutor') {
      tutorCalls++;
      return tutorCalls === 1
        ? makeCandidate('Revela solución.')
        : { questionReplacements: [makeCandidate('Nuevo intento.').questions[0]] };
    }
    evaluatorCalls++;
    return evaluatorCalls === 1 ? makeReport('mixed') : brokenSecondReport;
  });

  assert.deepEqual(await graph.execute(input), {
    status: 'ERROR',
    error: { code: 'INVALID_REPORT', llmCode: 'INVALID_OUTPUT' },
  });
  assert.deepEqual(calls.map(c => c.agent), ['tutor', 'evaluator', 'tutor', 'evaluator']);
  assert.ok(!events.includes('applyFallback'));
});

test('Transient Evaluator error consumes the single shared retry while permanent error terminates in LLM_FAILURE', async (context) => {
  let failedOnce = false;
  const transient = await createIntegratedGraph(context, ({ request }) => {
    if (request.agent === 'evaluator' && !failedOnce) {
      failedOnce = true;
      throw { status: 529 };
    }
    return request.agent === 'tutor' ? makeCandidate() : makeReport();
  });
  assert.equal((await transient.graph.execute(input)).status, 'APPROVED');
  assert.deepEqual(transient.calls.map(c => c.agent), ['tutor', 'evaluator', 'evaluator']);

  const permanent = await createIntegratedGraph(context, ({ request }) => {
    if (request.agent === 'evaluator') throw { status: 401 };
    return makeCandidate();
  });
  assert.deepEqual(await permanent.graph.execute(input), {
    status: 'ERROR',
    error: { code: 'LLM_FAILURE', llmCode: 'AUTHENTICATION' },
  });
  assert.deepEqual(permanent.calls.map(c => c.agent), ['tutor', 'evaluator']);
});

test('Structurally invalid candidate is corrected before EvaluatorAgent is ever invoked', async (context) => {
  let tutorCalls = 0;
  const { graph, calls, events } = await createIntegratedGraph(
    context,
    ({ request }) => {
      if (request.agent === 'tutor') {
        tutorCalls++;
        return tutorCalls === 1 ? makeCandidate('INVALID_STRUCTURE') : makeCandidate();
      }
      return makeReport();
    },
    { rejectFirstStructure: true },
  );

  assert.equal((await graph.execute(input)).status, 'APPROVED');
  assert.deepEqual(calls.map(c => c.agent), ['tutor', 'tutor', 'evaluator']);
  assert.deepEqual(events, ['validateCandidate', 'planCorrection', 'validateCandidate', 'validateReport']);
});

test('one structural regeneration still permits the pedagogical round and fifth call', async (context) => {
  const candidate = makeCandidate();
  const responses = [{}, candidate, makeReport('question'),
    { questionReplacements: [{ ...candidate.questions[0], statement: '¿Qué mantiene su identificador al reasignar?' }] },
    makeReport()];
  const decisions = [];
  const { graph, calls } = await createIntegratedGraph(context, ({ callNumber }) => responses[callNumber - 1], {
    onLog: entry => {
      if (entry.event === 'learning-path.evaluation-decision') decisions.push(entry);
    },
  });

  assert.equal((await graph.execute(input)).status, 'APPROVED');
  assert.deepEqual(calls.map(call => call.agent), ['tutor', 'tutor', 'evaluator', 'tutor', 'evaluator']);
  assert.deepEqual(decisions.map(({ evaluation, correctionRounds, structuralRecoveryUsed, decision }) =>
    [evaluation, correctionRounds, structuralRecoveryUsed, decision]), [
    ['initial', 0, true, 'CORRECT'], ['reevaluation', 1, true, 'APPROVE'],
  ]);
});

test('pedagogical correction requires enough time and tokens for the evaluator', async context => {
  for (const [constraint, env] of [
    ['tokens', { LLM_EXECUTION_MAX_TOKENS: '79' }],
    ['time', { LLM_EXECUTION_TIMEOUT_MS: '5000', LLM_EVALUATOR_TIMEOUT_MS: '5000' }],
  ]) {
    await context.test(constraint, async subtest => {
      const { graph, calls } = await createIntegratedGraph(subtest, ({ request }) =>
        request.agent === 'tutor' ? makeCandidate() : makeReport('question'), { env });
      assert.deepEqual(await graph.execute(input), {
        status: 'ERROR', error: { code: 'BUDGET_EXHAUSTED', llmCode: 'BUDGET_EXHAUSTED' },
      });
      assert.deepEqual(calls.map(call => call.agent), ['tutor', 'evaluator']);
    });
  }
});

test('H-04: a question defect and multiple feedback defects authorize one complete replacement', async (context) => {
  const initial = makeCandidate('Seguro confundes nombre y valor; la respuesta es el valor.');
  const fixedFeedback = '¿Qué parte del marcador permanece igual cuando sube el conteo?';
  const multiFeedbackReport = makeReport('question');
  multiFeedbackReport.feedbackChecks[0].criteria.indirectness = 0;
  multiFeedbackReport.feedbackChecks[0].criteria.diagnosticPrudence = 0;
  multiFeedbackReport.issues.push(
    {
      scope: 'FEEDBACK', questionId: 'q1', optionId: 'B', criterion: 'indirectness',
      reason: 'Revela directamente la solución.', correctionInstruction: 'Guiar con pregunta indirecta sin revelar la respuesta.',
    },
    {
      scope: 'FEEDBACK', questionId: 'q1', optionId: 'B', criterion: 'diagnosticPrudence',
      reason: 'Afirma un diagnóstico cerrado.', correctionInstruction: 'Plantear la confusión como hipótesis.',
    },
  );
  const evalOutputs = [multiFeedbackReport, makeReport()];
  const planned = [];
  let tutorCalls = 0;

  const { graph, calls } = await createIntegratedGraph(
    context,
    ({ request }) => {
      if (request.agent === 'tutor') {
        tutorCalls++;
        return tutorCalls === 1
          ? initial
          : { questionReplacements: [makeCandidate(fixedFeedback).questions[0]] };
      }
      return evalOutputs.shift();
    },
    { onPlannedTargets: targets => planned.push(targets) },
  );

  const result = await graph.execute(input);
  assert.equal(result.status, 'APPROVED');
  assert.deepEqual(planned, [['q1']]);
  assert.equal(result.learningPath.questions[0].options.find(option => option.id === 'B').feedback, fixedFeedback);
  assert.deepEqual(calls.map(c => c.agent), ['tutor', 'evaluator', 'tutor', 'evaluator']);
});

test('H-04: question and feedback findings use one complete question replacement', async (context) => {
  const initial = makeCandidate();
  const updatedQ1 = structuredClone(initial.questions[0]);
  updatedQ1.statement = 'En el marcador del partido, ¿qué elemento cambia al anotar un nuevo gol?';
  updatedQ1.options[1].feedback = '¿Qué dato se actualiza?';

  const multiQuestionReport = makeReport();
  multiQuestionReport.questionChecks[0].criteria.clarity = 0;
  multiQuestionReport.questionChecks[0].criteria.narrativeConsistency = 0;
  multiQuestionReport.feedbackChecks[0].criteria.indirectness = 0;
  multiQuestionReport.issues.push(
    {
      scope: 'QUESTION', questionId: 'q1', criterion: 'clarity',
      reason: 'Enunciado poco preciso.', correctionInstruction: 'Precisar el enunciado de q1.',
    },
    {
      scope: 'QUESTION', questionId: 'q1', criterion: 'narrativeConsistency',
      reason: 'Analogía inconsistente.', correctionInstruction: 'Alinear el enunciado de q1 con la fuente.',
    },
    {
      scope: 'FEEDBACK', questionId: 'q1', optionId: 'B', criterion: 'indirectness',
      reason: 'Pista demasiado directa.', correctionInstruction: 'Formular pregunta indirecta.',
    },
  );
  const evalOutputs = [multiQuestionReport, makeReport()];
  const planned = [];
  let tutorCalls = 0;

  const { graph, calls } = await createIntegratedGraph(
    context,
    ({ request }) => {
      if (request.agent === 'tutor') {
        tutorCalls++;
        return tutorCalls === 1
          ? initial
          : { questionReplacements: [updatedQ1] };
      }
      return evalOutputs.shift();
    },
    { onPlannedTargets: targets => planned.push(targets) },
  );

  const result = await graph.execute(input);
  assert.equal(result.status, 'APPROVED');
  assert.deepEqual(planned, [['q1']]);
  assert.equal(result.learningPath.questions[0].statement, updatedQ1.statement);
  assert.deepEqual(calls.map(c => c.agent), ['tutor', 'evaluator', 'tutor', 'evaluator']);
});

test('distinct affected questions are each replaced once, in the original order', async (context) => {
  const initial = makeCandidate();
  const updated = makeCandidate('¿Qué cambia en la ficha?').questions;
  updated[1].options[1].feedback = '¿Qué valor conserva su identificador?';
  const report = makeReport('feedback');
  report.feedbackChecks[2].criteria.indirectness = 0;
  report.issues.push({
    scope: 'FEEDBACK', questionId: 'q2', optionId: 'B', criterion: 'indirectness',
    reason: 'El feedback revela la solución.', correctionInstruction: 'Reformular la pista.',
  });
  const { graph, calls } = await createIntegratedGraph(context, ({ callNumber }) => [
    initial, report, { questionReplacements: [updated[1], updated[0]] }, makeReport(),
  ][callNumber - 1]);
  const result = await graph.execute(input);
  assert.equal(result.status, 'APPROVED');
  assert.deepEqual(result.learningPath.questions.map(canonicalOptions), updated);
  assert.deepEqual(calls.map(call => call.agent), ['tutor', 'evaluator', 'tutor', 'evaluator']);
});

test('a localized passing report cannot discard a blocking verdict on an unchanged question', async (context) => {
  const initial = makeCandidate();
  const report = makeReport('question');
  report.questionChecks[1].criteria.clarity = 0;
  report.issues.push({
    scope: 'QUESTION', questionId: 'q2', criterion: 'clarity',
    reason: 'Confunde el valor con el identificador.', correctionInstruction: 'Precisar cuál cambia.',
  });
  const corrected = [
    { ...initial.questions[0], statement: '¿Qué cambia al actualizar el valor de la casilla?' },
    initial.questions[1],
  ];
  const { graph, calls } = await createIntegratedGraph(context, ({ callNumber }) => [
    initial, report, { questionReplacements: corrected }, makeReport(),
  ][callNumber - 1]);
  assert.deepEqual(await graph.execute(input), { status: 'ERROR', error: { code: 'PERSISTENT_DEFECTS' } });
  assert.deepEqual(calls.map(call => call.agent), ['tutor', 'evaluator', 'tutor', 'evaluator']);
  assert.deepEqual(requestedScope({ messages: [null, { content: calls[3].userMessage }] }),
    { mode: 'LOCAL', candidateRevision: 2, questionIds: ['q1'] });
});

test('rejected replacements and invalid combined candidates emit safe diagnostics before reevaluation', async (context) => {
  const candidate = makeCandidate();
  const [first, second] = candidate.questions;
  const cases = [
    { replacements: [], reason: 'REPLACEMENT_MISSING' },
    { replacements: [first, second], reason: 'REPLACEMENT_UNAUTHORIZED' },
    { replacements: [first, first], reason: 'REPLACEMENT_DUPLICATE' },
    { replacements: [{ ...first, sourceIds: ['private-source-reference'] }], revisionViolation: true },
    { replacements: [{ ...first, conceptIds: ['different-concept'] }], revisionViolation: true },
  ];
  for (const { replacements, reason, revisionViolation } of cases) {
    await context.test(reason ?? `REVISION_INVARIANTS ${replacements[0].sourceIds[0]}`, async (subtest) => {
      const logs = [];
      const { graph, calls } = await createIntegratedGraph(subtest, ({ callNumber }) => [
        candidate, makeReport('mixed'), { questionReplacements: replacements },
      ][callNumber - 1], { onLog: entry => logs.push(entry) });
      const errorCode = 'INVALID_CORRECTION';
      assert.deepEqual(await graph.execute(input), { status: 'ERROR', error: { code: errorCode } });
      assert.deepEqual(calls.map(call => call.agent), ['tutor', 'evaluator', 'tutor']);
      const failures = logs.filter(entry => entry.event === 'learning-path.correction-rejected');
      assert.equal(failures.length, 1);
      const [failure] = failures;
      assert.equal(failure.executionId, logs.find(entry => entry.event === 'llm.attempt').executionId);
      assert.equal(failure.mode, 'TARGETED');
      assert.equal(failure.code, errorCode);
      if (reason) {
        assert.deepEqual([failure.stage, failure.reason, failure.expectedCount, failure.receivedCount],
          ['apply-replacements', reason, 1, replacements.length]);
      } else if (revisionViolation) {
        assert.equal(failure.stage, 'apply-replacements');
        assert.equal(failure.reason, 'REVISION_INVARIANTS');
      }
      assert.doesNotMatch(JSON.stringify(failures), /private-source-reference|Una variable asocia/);
    });
  }
});

test('H-04: localizable GLOBAL defect with valid targets triggers targeted correction and reevaluation', async (context) => {
  const initial = makeCandidate();
  const updatedQ2 = structuredClone(initial.questions[1]);
  updatedQ2.statement = 'Después de actualizar el marcador con un nuevo gol, ¿qué ocurre con el valor anterior?';

  const globalLocalizedReport = makeReport();
  globalLocalizedReport.globalChecks.coherence = 0;
  globalLocalizedReport.issues.push({
    scope: 'GLOBAL',
    criterion: 'coherence',
    reason: 'La segunda pregunta rompe la continuidad con el escenario del marcador.',
    correctionInstruction: 'Reescribir q2 manteniendo la narrativa del marcador.',
    targets: [{ scope: 'QUESTION', questionId: 'q2' }],
  });
  const evalOutputs = [globalLocalizedReport, makeReport()];
  const planned = [];
  let tutorCalls = 0;

  const { graph, calls } = await createIntegratedGraph(
    context,
    ({ request }) => {
      if (request.agent === 'tutor') {
        tutorCalls++;
        return tutorCalls === 1
          ? initial
          : { questionReplacements: [updatedQ2] };
      }
      return evalOutputs.shift();
    },
    { onPlannedTargets: targets => planned.push(targets) },
  );

  const result = await graph.execute(input);
  assert.equal(result.status, 'APPROVED');
  assert.deepEqual(planned, [['q2']]);
  assert.equal(result.learningPath.questions[1].statement, updatedQ2.statement);
  assert.deepEqual(calls.map(c => c.agent), ['tutor', 'evaluator', 'tutor', 'evaluator']);
  assert.deepEqual(requestedScope({ messages: [null, { content: calls[3].userMessage }] }),
    { mode: 'FULL', candidateRevision: 2, questionIds: ['q1', 'q2'] });
});

test('N-03: two failed criteria on one distractor apply early fallback once', async (context) => {
  const makeMultiFeedbackFailureReport = () => {
    const report = makeReport();
    report.feedbackChecks[0].criteria.indirectness = 0;
    report.feedbackChecks[0].criteria.diagnosticPrudence = 0;
    report.issues.push(
      {
        scope: 'FEEDBACK', questionId: 'q1', optionId: 'B', criterion: 'indirectness',
        reason: 'Revela directamente la solución.', correctionInstruction: 'Guiar con pregunta indirecta sin revelar la respuesta.',
      },
      {
        scope: 'FEEDBACK', questionId: 'q1', optionId: 'B', criterion: 'diagnosticPrudence',
        reason: 'Afirma un diagnóstico cerrado.', correctionInstruction: 'Plantear la confusión como hipótesis.',
      },
    );
    return report;
  };

  const logs = [];
  const { graph, calls, events } = await createIntegratedGraph(context, ({ request }) =>
    request.agent === 'tutor'
      ? makeCandidate('Seguro confundes nombre y valor; es el valor.')
      : makeMultiFeedbackFailureReport(), { onLog: entry => logs.push(entry) });

  const result = await graph.execute(input);
  assert.equal(result.status, 'APPROVED');
  assert.deepEqual(result.fallbackTargets, [{ scope: 'FEEDBACK', questionId: 'q1', optionId: 'B' }]);
  assert.equal(result.learningPath.questions[0].options.find(option => option.id === 'B').feedback, 'Revisa qué cambia y qué permanece en el ejemplo.');
  assert.deepEqual(calls.map(c => c.agent), ['tutor', 'evaluator']);
  assert.equal(events.at(-1), 'applyFallback');
  const logged = logs.find(entry => entry.event === 'learning-path.evaluation-decision');
  assert.deepEqual([logged.evaluation, logged.correctionRounds, logged.decision, logged.code, logged.reason],
    ['initial', 0, 'FALLBACK', 'APPROVED_WITH_FALLBACK', 'SINGLE_DISTRACTOR']);
  assert.deepEqual(logged.failedCriteria, { QUESTION: {}, FEEDBACK: { indirectness: 1, diagnosticPrudence: 1 }, GLOBAL: {} });
  assert.equal(logged.affectedDistractors, 1);
  assert.equal(logged.substitutedDistractors, 1);
});
