require('reflect-metadata');
const assert = require('node:assert/strict');
const { test } = require('node:test');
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
const { validateEvaluationReport } = require('../dist/tutoring/validators/evaluation-report.validator.js');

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
  if (defect === 'feedback') {
    report.feedbackChecks[0].criteria.indirectness = 0;
    report.issues.push({
      scope: 'FEEDBACK', questionId: 'q1', optionId: 'B', criterion: 'indirectness',
      reason: 'El feedback revela directamente la respuesta correcta.',
      correctionInstruction: 'Sustituirlo por una pregunta indirecta sobre identificador y valor.',
    });
  }
  if (defect === 'question') {
    report.questionChecks[0].criteria.narrativeConsistency = 0;
    report.issues.push({
      scope: 'QUESTION', questionId: 'q1', criterion: 'narrativeConsistency',
      reason: 'La analogía distorsiona el concepto de variable.',
      correctionInstruction: 'Ajustar la pregunta para mantener correspondencia fiel con la fuente.',
    });
  }
  if (defect === 'global') {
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
  context.mock.method(Logger.prototype, 'log', () => {});
  const calls = [];
  const events = [];

  const provider = new MockLlmProvider(async (request, callOptions) => {
    calls.push({ agent: request.agent, promptVersion: request.promptVersion, userMessage: request.messages[1].content });
    const output = await respond({ request, callOptions, callNumber: calls.length });
    return { output, usage: { inputTokens: 10, outputTokens: 10 } };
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
        if (options.rejectFirstStructure && candidate.questions[0].options[1].feedback === 'INVALID_STRUCTURE') {
          return { valid: false, diagnostics: ['Estructura inválida inicial'] };
        }
        return { valid: true };
      },
      validateReport(learningPathInput, candidate, report) {
        events.push('validateReport');
        return validateEvaluationReport(learningPathInput, candidate, report);
      },
      planCorrection(_learningPathInput, _candidate, evidence) {
        events.push('planCorrection');
        if ('diagnostics' in evidence) return { mode: 'FULL_REGENERATION' };
        const rawTargets = [];
        for (const issue of evidence.issues) {
          if (issue.scope === 'QUESTION') {
            rawTargets.push({ scope: 'QUESTION', questionId: issue.questionId });
          } else if (issue.scope === 'FEEDBACK') {
            rawTargets.push({ scope: 'FEEDBACK', questionId: issue.questionId, optionId: issue.optionId });
          } else if (issue.scope === 'GLOBAL') {
            if (!issue.targets || issue.targets.length === 0) return { mode: 'FULL_REGENERATION' };
            rawTargets.push(...issue.targets);
          }
        }
        const replacedQuestions = new Set(
          rawTargets.filter(target => target.scope === 'QUESTION').map(target => target.questionId),
        );
        const deduped = new Map();
        for (const target of rawTargets) {
          if (target.scope === 'FEEDBACK' && replacedQuestions.has(target.questionId)) continue;
          const key = target.scope === 'QUESTION'
            ? JSON.stringify(['QUESTION', target.questionId])
            : JSON.stringify(['FEEDBACK', target.questionId, target.optionId]);
          if (!deduped.has(key)) deduped.set(key, target);
        }
        const authorizedTargets = [...deduped.values()];
        if (authorizedTargets.length === 0) return { mode: 'FULL_REGENERATION' };
        if (options.onPlannedTargets) options.onPlannedTargets(authorizedTargets);
        return { mode: 'TARGETED', authorizedTargets };
      },
      applyCorrection(correction, replacements) {
        events.push('applyCorrection');
        const expectedKeys = new Set(correction.authorizedTargets.map(target => (
          target.scope === 'QUESTION'
            ? JSON.stringify(['QUESTION', target.questionId])
            : JSON.stringify(['FEEDBACK', target.questionId, target.optionId])
        )));
        const appliedKeys = new Set();
        const next = structuredClone(correction.candidate);
        for (const replacement of replacements.questionReplacements) {
          const key = JSON.stringify(['QUESTION', replacement.id]);
          if (!expectedKeys.has(key) || appliedKeys.has(key)) return null;
          const index = next.questions.findIndex(q => q.id === replacement.id);
          if (index === -1) return null;
          next.questions[index] = replacement;
          appliedKeys.add(key);
        }
        for (const replacement of replacements.feedbackReplacements) {
          const key = JSON.stringify(['FEEDBACK', replacement.questionId, replacement.optionId]);
          if (!expectedKeys.has(key) || appliedKeys.has(key)) return null;
          const question = next.questions.find(q => q.id === replacement.questionId);
          if (!question || question.correctOptionId === replacement.optionId) return null;
          const option = question.options.find(o => o.id === replacement.optionId);
          if (!option) return null;
          option.feedback = replacement.feedback;
          appliedKeys.add(key);
        }
        return appliedKeys.size === expectedKeys.size ? next : null;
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

test('Nest TutoringModule resolves EvaluatorAgent and approves a valid candidate in 2 shared-budget calls', async (context) => {
  const candidate = makeCandidate();
  const { graph, evaluator, tutor, calls, events } = await createIntegratedGraph(context, ({ request }) =>
    request.agent === 'tutor' ? candidate : makeReport());

  assert.ok(evaluator instanceof EvaluatorAgent);
  assert.ok(tutor instanceof TutorAgent);

  const result = await graph.execute(input);
  assert.deepEqual(result, { status: 'APPROVED', learningPath: candidate, fallbackTargets: [] });
  assert.deepEqual(calls.map(c => c.agent), ['tutor', 'evaluator']);
  assert.deepEqual(events, ['validateCandidate', 'validateReport']);
  assert.ok(calls[1].userMessage.includes(input.academicContext.sources[0].content));
});

test('Feedback defect triggers targeted correction, revalidation and full reevaluation of the updated candidate', async (context) => {
  const initial = makeCandidate('El valor de la casilla es lo que cambia.');
  const fixedFeedback = '¿Qué elemento conserva su etiqueta cuando cambia el marcador?';
  const evalOutputs = [makeReport('feedback'), makeReport()];
  let tutorCalls = 0;

  const { graph, calls, events } = await createIntegratedGraph(context, ({ request }) => {
    if (request.agent === 'tutor') {
      tutorCalls++;
      return tutorCalls === 1
        ? initial
        : { feedbackReplacements: [{ questionId: 'q1', optionId: 'B', feedback: fixedFeedback }], questionReplacements: [] };
    }
    return evalOutputs.shift();
  });

  const result = await graph.execute(input);
  assert.equal(result.status, 'APPROVED');
  assert.equal(result.learningPath.questions[0].options[1].feedback, fixedFeedback);
  assert.deepEqual(result.fallbackTargets, []);
  assert.deepEqual(calls.map(c => c.agent), ['tutor', 'evaluator', 'tutor', 'evaluator']);
  assert.deepEqual(events, ['validateCandidate', 'validateReport', 'planCorrection', 'applyCorrection', 'validateCandidate', 'validateReport']);
  assert.ok(calls[3].userMessage.includes(fixedFeedback));
});

test('Persistent QUESTION or GLOBAL defects terminate in PERSISTENT_DEFECTS after 1 correction round and 4 calls', async (context) => {
  for (const defect of ['question', 'global']) {
    await context.test(defect, async (subtest) => {
      let tutorCalls = 0;
      const { graph, calls } = await createIntegratedGraph(subtest, ({ request }) => {
        if (request.agent === 'tutor') {
          tutorCalls++;
          if (tutorCalls === 2 && defect === 'question') {
            return { feedbackReplacements: [], questionReplacements: [makeCandidate().questions[0]] };
          }
          return makeCandidate();
        }
        return makeReport(defect);
      });

      assert.deepEqual(await graph.execute(input), { status: 'ERROR', error: { code: 'PERSISTENT_DEFECTS' } });
      assert.deepEqual(calls.map(c => c.agent), ['tutor', 'evaluator', 'tutor', 'evaluator']);
    });
  }
});

test('Persistent isolated feedback defect after correction uses deterministic fallback only on the reported distractor', async (context) => {
  const initial = makeCandidate('Respuesta revelada.');
  let tutorCalls = 0;
  const { graph, calls, events } = await createIntegratedGraph(context, ({ request }) => {
    if (request.agent === 'tutor') {
      tutorCalls++;
      return tutorCalls === 1
        ? initial
        : { feedbackReplacements: [{ questionId: 'q1', optionId: 'B', feedback: 'Sigue revelando.' }], questionReplacements: [] };
    }
    return makeReport('feedback');
  });

  const result = await graph.execute(input);
  assert.equal(result.status, 'APPROVED');
  assert.deepEqual(result.fallbackTargets, [{ scope: 'FEEDBACK', questionId: 'q1', optionId: 'B' }]);
  assert.equal(result.learningPath.questions[0].options[1].feedback, 'Revisa qué cambia y qué permanece en el ejemplo.');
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
    { evaluatorOverride: { evaluate: async () => incomplete } },
  );

  assert.deepEqual(await graph.execute(input), { status: 'ERROR', error: { code: 'INVALID_REPORT' } });
  assert.deepEqual(events, ['validateCandidate', 'validateReport']);
});

test('Reevaluation failure after correction never reuses the prior candidate report to authorize fallback', async (context) => {
  let tutorCalls = 0;
  let evaluatorCalls = 0;
  const brokenSecondReport = makeReport('feedback');
  brokenSecondReport.issues = [];

  const { graph, calls, events } = await createIntegratedGraph(context, ({ request }) => {
    if (request.agent === 'tutor') {
      tutorCalls++;
      return tutorCalls === 1
        ? makeCandidate('Revela solución.')
        : { feedbackReplacements: [{ questionId: 'q1', optionId: 'B', feedback: 'Nuevo intento.' }], questionReplacements: [] };
    }
    evaluatorCalls++;
    return evaluatorCalls === 1 ? makeReport('feedback') : brokenSecondReport;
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

test('H-04: multiple failed criteria on the same distractor deduplicate to a single authorized FEEDBACK target', async (context) => {
  const initial = makeCandidate('Seguro confundes nombre y valor; la respuesta es el valor.');
  const fixedFeedback = '¿Qué parte del marcador permanece igual cuando sube el conteo?';
  const multiFeedbackReport = makeReport();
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
          : { feedbackReplacements: [{ questionId: 'q1', optionId: 'B', feedback: fixedFeedback }], questionReplacements: [] };
      }
      return evalOutputs.shift();
    },
    { onPlannedTargets: targets => planned.push(targets) },
  );

  const result = await graph.execute(input);
  assert.equal(result.status, 'APPROVED');
  assert.deepEqual(planned, [[{ scope: 'FEEDBACK', questionId: 'q1', optionId: 'B' }]]);
  assert.equal(result.learningPath.questions[0].options[1].feedback, fixedFeedback);
  assert.deepEqual(calls.map(c => c.agent), ['tutor', 'evaluator', 'tutor', 'evaluator']);
});

test('H-04: multiple failed criteria on a question absorb its feedback target and apply targeted question replacement', async (context) => {
  const initial = makeCandidate();
  const updatedQ1 = structuredClone(initial.questions[0]);
  updatedQ1.statement = 'En el marcador del partido, ¿qué elemento cambia al anotar un nuevo gol?';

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
          : { feedbackReplacements: [], questionReplacements: [updatedQ1] };
      }
      return evalOutputs.shift();
    },
    { onPlannedTargets: targets => planned.push(targets) },
  );

  const result = await graph.execute(input);
  assert.equal(result.status, 'APPROVED');
  assert.deepEqual(planned, [[{ scope: 'QUESTION', questionId: 'q1' }]]);
  assert.equal(result.learningPath.questions[0].statement, updatedQ1.statement);
  assert.deepEqual(calls.map(c => c.agent), ['tutor', 'evaluator', 'tutor', 'evaluator']);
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
          : { feedbackReplacements: [], questionReplacements: [updatedQ2] };
      }
      return evalOutputs.shift();
    },
    { onPlannedTargets: targets => planned.push(targets) },
  );

  const result = await graph.execute(input);
  assert.equal(result.status, 'APPROVED');
  assert.deepEqual(planned, [[{ scope: 'QUESTION', questionId: 'q2' }]]);
  assert.equal(result.learningPath.questions[1].statement, updatedQ2.statement);
  assert.deepEqual(calls.map(c => c.agent), ['tutor', 'evaluator', 'tutor', 'evaluator']);
});

test('N-03: persistent failure of two criteria on the same distractor applies fallback without duplicating targets', async (context) => {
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

  let tutorCalls = 0;
  const { graph, calls, events } = await createIntegratedGraph(context, ({ request }) => {
    if (request.agent === 'tutor') {
      tutorCalls++;
      return tutorCalls === 1
        ? makeCandidate('Seguro confundes nombre y valor; es el valor.')
        : { feedbackReplacements: [{ questionId: 'q1', optionId: 'B', feedback: 'Sigue revelando y diagnosticando.' }], questionReplacements: [] };
    }
    return makeMultiFeedbackFailureReport();
  });

  const result = await graph.execute(input);
  assert.equal(result.status, 'APPROVED');
  assert.deepEqual(result.fallbackTargets, [{ scope: 'FEEDBACK', questionId: 'q1', optionId: 'B' }]);
  assert.equal(result.learningPath.questions[0].options[1].feedback, 'Revisa qué cambia y qué permanece en el ejemplo.');
  assert.deepEqual(calls.map(c => c.agent), ['tutor', 'evaluator', 'tutor', 'evaluator']);
  assert.equal(events.at(-1), 'applyFallback');
});
