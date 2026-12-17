require('reflect-metadata');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { compactReport } = require('../test-support/evaluation-wire.cjs');
const { Logger } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const { Test } = require('@nestjs/testing');
const { z } = require('zod');
const { AppModule } = require('../dist/app.module.js');
const { MockLlmProvider } = require('../dist/llm/adapters/mock-llm.provider.js');
const { LlmConfig } = require('../dist/llm/config/llm.config.js');
const { LlmError } = require('../dist/llm/llm-error.js');
const { LlmService } = require('../dist/llm/llm.service.js');
const { TutoringModule } = require('../dist/tutoring/tutoring.module.js');
const { LEARNING_PATH_COLLABORATORS } = require('../dist/tutoring/graphs/learning-path/learning-path.collaborators.js');
const { RUBRIC_VERSION } = require('../dist/tutoring/graphs/learning-path/learning-path.contracts.js');
const { LearningPathGraph } = require('../dist/tutoring/graphs/learning-path/learning-path.graph.js');

const input = {
  subject: 'Programación',
  topic: 'Variables',
  phase: 'FUNDAMENTALS',
  learningObjective: 'Distinguir el nombre y el valor de una variable',
  academicContext: { sources: [{ sourceId: 's1', content: 'Una reasignación cambia el valor asociado.' }] },
  narrativeTheme: 'Fútbol',
  questionCount: 1,
  optionsPerQuestion: 2,
};
const target = { scope: 'FEEDBACK', questionId: 'q1', optionId: 'B' };
const issue = {
  ...target,
  criterion: 'indirectness',
  reason: 'El feedback adelanta la respuesta.',
  correctionInstruction: 'Preguntar qué permanece al cambiar el valor.',
};

function candidateFor(topic = input.topic, feedback = '¿Qué parte se modifica?') {
  return {
    conceptualPlan: {
      prioritizationRationale: 'El concepto cubre el objetivo de Fundamentos.',
      concepts: [{ id: 'c1', concept: topic, objective: 'Reconocer el contenido de una variable' }],
    },
    narrativeContext: {
      title: 'El marcador',
      description: 'Un equipo anota un gol.',
      mappings: [{ academicConcept: topic, narrativeElement: 'Casilla identificada' }],
      limitations: ['No representa las reglas de tipos.'],
    },
    questions: [{
      id: 'q1',
      conceptIds: ['c1'],
      statement: '¿Qué cambia después del gol?',
      options: [
        { id: 'A', text: 'El valor de la casilla.' },
        { id: 'B', text: 'El nombre de la casilla.', possibleMisconception: 'Confunde nombre y valor.', feedback },
      ],
      correctOptionId: 'A',
      academicJustification: 'La reasignación conserva el identificador.',
      sourceIds: ['s1'],
    }],
  };
}

function reportWith(defect) {
  const report = {
    rubricVersion: RUBRIC_VERSION,
    questionChecks: [{ questionId: 'q1', criteria: {
      academicFidelity: 1, conceptualAlignment: 1, reflection: 1, clarity: 1,
      uniqueCorrectAnswer: 1, distractorQuality: 1, indirectness: 1, narrativeConsistency: 1,
    } }],
    feedbackChecks: [{ questionId: 'q1', optionId: 'B', criteria: {
      relevance: 1, academicFidelity: 1, indirectness: 1, usefulness: 1, clarity: 1, diagnosticPrudence: 1,
    } }],
    globalChecks: { coverage: 1, progression: 1, coherence: 1 },
    issues: [],
    suggestions: ['Se puede ampliar la analogía.'],
  };
  if (defect === 'feedback' || defect === 'mixed') {
    report.feedbackChecks[0].criteria.indirectness = 0;
    report.issues.push(issue);
  }
  if (defect === 'question' || defect === 'mixed') {
    report.questionChecks[0].criteria.academicFidelity = 0;
    report.issues.push({
      scope: 'QUESTION', questionId: 'q1', criterion: 'academicFidelity',
      reason: 'La explicación contradice la fuente.', correctionInstruction: 'Reemplazar la pregunta.',
    });
  }
  if (defect === 'global') {
    report.globalChecks.coverage = 0;
    report.issues.push({
      scope: 'GLOBAL', criterion: 'coverage',
      reason: 'El plan omite el concepto prioritario.', correctionInstruction: 'Regenerar la cobertura.',
    });
  }
  return report;
}

function fixtures(context, options = {}) {
  context.mock.method(Logger.prototype, 'log', entry => options.onLog?.(entry));
  const events = [];
  const budgets = [];
  const corrections = [];
  const evaluated = [];
  const calls = [];

  const provider = new MockLlmProvider(({ agent }) => {
    calls.push(agent);
    if (options.transientFirstCall && calls.length === 1) throw { status: 529 };
    return { output: { fixture: true }, usage: { inputTokens: calls.length === 3 && options.correctionUsage ? 15 : 3, outputTokens: 3 } };
  });
  const llm = new LlmService(provider, new LlmConfig({
    LLM_TUTOR_MODEL: 'claude-tutor-fixture',
    LLM_TUTOR_MAX_OUTPUT_TOKENS: '10',
    LLM_EVALUATOR_MODEL: 'claude-evaluator-fixture',
    LLM_EVALUATOR_MAX_OUTPUT_TOKENS: '10',
    LLM_EXECUTION_MAX_TOKENS: String(options.maxTokens ?? 1000),
  }));

  async function charge(agent, budget) {
    budgets.push([agent, budget]);
    await llm.generateStructured({
      agent,
      promptVersion: 'graph-fixture',
      messages: [{ role: 'user', content: 'fixture' }],
      schema: z.strictObject({ fixture: z.literal(true) }),
    }, budget);
  }

  const ports = {
    tutor: {
      async generate(learningPathInput, budget) {
        events.push('generate');
        await charge('tutor', budget);
        if (options.invalidTutor) throw new LlmError('INVALID_OUTPUT');
        if (options.expireAfterGeneration) context.mock.method(budget, 'remainingMs', () => 0);
        return candidateFor(learningPathInput.topic);
      },
      async correct(correction, budget) {
        events.push('correct');
        corrections.push(correction);
        await charge('tutor', budget);
        if (correction.mode === 'FULL_REGENERATION') {
          return candidateFor(correction.learningPathInput.topic, 'Feedback regenerado');
        }
        const question = candidateFor(correction.learningPathInput.topic, 'Feedback corregido').questions[0];
        return { questionReplacements: [question] };
      },
    },
    evaluator: {
      async evaluate(_learningPathInput, candidate, budget, scope) {
        events.push('evaluate');
        evaluated.push(candidate);
        await charge('evaluator', budget);
        if (options.invalidEvaluator) throw new LlmError('INVALID_OUTPUT');
        const report = options.reports ? options.reports.shift() : reportWith();
        return compactReport(report, scope);
      },
    },
    validation: {
      validateCandidate(_learningPathInput, candidate) {
        events.push('validateCandidate');
        if (options.invalidStructure && candidate.questions[0].options[1].feedback !== 'Feedback regenerado') {
          return { valid: false, diagnostics: ['fixture-structure'] };
        }
        return { valid: true };
      },
      validateReport(_learningPathInput, _candidate, report) {
        events.push('validateReport');
        return !options.rejectReport && report.questionChecks[0].questionId === 'q1';
      },
      planCorrection(_learningPathInput, _candidate, evidence) {
        events.push('planCorrection');
        if ('diagnostics' in evidence || evidence.issues.some(item => item.scope === 'GLOBAL')) {
          return { mode: 'FULL_REGENERATION' };
        }
        return { mode: 'TARGETED', authorizedQuestionIds: [target.questionId] };
      },
      applyCorrection(correction, replacements) {
        events.push('applyCorrection');
        assert.deepEqual(correction.authorizedQuestionIds, [target.questionId]);
        correction.candidate.questions[0] = replacements.questionReplacements[0];
        return { candidate: correction.candidate };
      },
      applyFallback(_learningPathInput, _candidate, issues) {
        events.push('fallback');
        assert.deepEqual(issues, [issue]);
        const { questionId, optionId } = target;
        return [{ questionId, optionId, feedback: 'Fallback simulado' }];
      },
    },
  };

  return { graph: new LearningPathGraph(llm, ports), llm, ports, events, calls, budgets, corrections, evaluated };
}

test('a valid generation and report approve with two ordinary calls through Nest DI', async (context) => {
  const fixture = fixtures(context);
  const module = await Test.createTestingModule({ imports: [TutoringModule] })
    .overrideProvider(LEARNING_PATH_COLLABORATORS).useValue(fixture.ports)
    .overrideProvider(LlmService).useValue(fixture.llm)
    .compile();
  try {
    const result = await module.get(LearningPathGraph).execute(input);
    assert.deepEqual(result, { status: 'APPROVED', learningPath: candidateFor(), fallbackTargets: [] });
    assert.deepEqual(fixture.events, ['generate', 'validateCandidate', 'evaluate', 'validateReport']);
    assert.deepEqual(fixture.calls, ['tutor', 'evaluator']);
    assert.equal(new Set(fixture.budgets.map(([, budget]) => budget)).size, 1);
    assert.equal(fixture.budgets[0][1].snapshot().calls, 2);
  } finally {
    await module.close();
  }
});

test('TutoringModule wires real collaborators and never approves content without valid LLM config', async (context) => {
  const f = fixtures(context);
  assert.deepEqual(
    await new LearningPathGraph(f.llm, null).execute(input),
    { status: 'ERROR', error: { code: 'NOT_CONFIGURED' } },
  );

  const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
  try {
    const collaborators = app.get(LEARNING_PATH_COLLABORATORS);
    assert.ok(collaborators);
    assert.equal(typeof collaborators.tutor.generate, 'function');
    assert.equal(typeof collaborators.evaluator.evaluate, 'function');
    assert.equal(typeof collaborators.validation.validateCandidate, 'function');
    assert.deepEqual(await app.get(LearningPathGraph).execute(input),
      { status: 'ERROR', error: { code: 'LLM_FAILURE', llmCode: 'CONFIGURATION' } });
  } finally {
    await app.close();
  }
});

test('a structurally invalid candidate is regenerated before the evaluator can see it', async (context) => {
  const f = fixtures(context, { invalidStructure: true });
  assert.equal((await f.graph.execute(input)).status, 'APPROVED');
  assert.deepEqual(f.events, ['generate', 'validateCandidate', 'planCorrection', 'correct',
    'validateCandidate', 'evaluate', 'validateReport']);
  assert.deepEqual(f.calls, ['tutor', 'tutor', 'evaluator']);
  assert.deepEqual(f.corrections[0].diagnostics, ['fixture-structure']);
  assert.equal(f.evaluated[0].questions[0].options[1].feedback, 'Feedback regenerado');
});

test('Tutor INVALID_OUTPUT regenerates from original input without a fabricated candidate or report', async (context) => {
  const f = fixtures(context, { invalidTutor: true });
  const original = {
    ...input,
    academicContext: { sources: [{ sourceId: 's1', content: '  Fuente original con espacios.\n' }] },
  };
  assert.equal((await f.graph.execute(original)).status, 'APPROVED');
  assert.deepEqual(f.corrections, [{ mode: 'FULL_REGENERATION', cause: 'INVALID_OUTPUT', learningPathInput: original }]);
  assert.deepEqual(f.events, ['generate', 'correct', 'validateCandidate', 'evaluate', 'validateReport']);
  assert.deepEqual(f.calls, ['tutor', 'tutor', 'evaluator']);
  assert.equal(f.budgets[0][1].snapshot().retries, 0);
});

test('a targeted correction is structurally validated and evaluated again as a whole', async (context) => {
  const initialReport = reportWith('mixed');
  const f = fixtures(context, { reports: [initialReport, reportWith()] });
  const result = await f.graph.execute(input);
  assert.equal(result.status, 'APPROVED');
  assert.deepEqual(result.fallbackTargets, []);
  assert.deepEqual(f.events, ['generate', 'validateCandidate', 'evaluate', 'validateReport',
    'planCorrection', 'correct', 'applyCorrection', 'validateCandidate', 'evaluate', 'validateReport']);
  assert.deepEqual(f.calls, ['tutor', 'evaluator', 'tutor', 'evaluator']);
  assert.equal(f.corrections.length, 1);
  assert.equal(f.corrections[0].mode, 'TARGETED');
  assert.deepEqual(f.corrections[0].issues, initialReport.issues);
  assert.equal(f.evaluated[1].questions[0].options[1].feedback, 'Feedback corregido');
});

test('a persistent question or global defect terminates after four calls and one correction', async (context) => {
  for (const defect of ['question', 'global']) {
    await context.test(defect, async (subtest) => {
      const f = fixtures(subtest, { reports: [reportWith(defect), reportWith(defect)] });
      assert.deepEqual(await f.graph.execute(input), { status: 'ERROR', error: { code: 'PERSISTENT_DEFECTS' } });
      assert.equal(f.corrections.length, 1);
      assert.deepEqual(f.calls, ['tutor', 'evaluator', 'tutor', 'evaluator']);
      assert.deepEqual(f.events, ['generate', 'validateCandidate', 'evaluate', 'validateReport',
        'planCorrection', 'correct', ...(defect === 'question' ? ['applyCorrection'] : []),
        'validateCandidate', 'evaluate', 'validateReport']);
    });
  }
});

test('an incomplete D11.5 report or a report rejected by the validator terminates immediately', async (context) => {
  const incomplete = reportWith();
  delete incomplete.globalChecks.coherence;
  for (const [name, options] of [
    ['missing required criterion', { reports: [incomplete] }],
    ['failed cross-checks', { reports: [reportWith('feedback')], rejectReport: true }],
  ]) {
    await context.test(name, async (subtest) => {
      const f = fixtures(subtest, options);
      assert.deepEqual(await f.graph.execute(input), { status: 'ERROR', error: { code: 'INVALID_REPORT' } });
      assert.deepEqual(f.calls, ['tutor', 'evaluator']);
      assert.equal(f.corrections.length, 0);
      assert.ok(!f.events.includes('fallback'));
    });
  }
});

test('early fallback replaces only feedback even if the validator mutates its input copy', async (context) => {
  const f = fixtures(context, { reports: [reportWith('feedback')] });
  const fallback = f.ports.validation.applyFallback;
  f.ports.validation.applyFallback = (learningPathInput, candidate, issues) => {
    const question = candidate.questions[0];
    question.correctOptionId = 'B';
    question.statement = 'Enunciado alterado';
    question.options[0].text = 'Alternativa alterada';
    candidate.conceptualPlan.concepts[0].concept = 'Plan alterado';
    return fallback(learningPathInput, candidate, issues);
  };
  const result = await f.graph.execute(input);
  const expected = structuredClone(f.evaluated[0]);
  expected.questions[0].options[1].feedback = 'Fallback simulado';
  assert.deepEqual(result, { status: 'APPROVED', learningPath: expected, fallbackTargets: [target] });
  assert.equal(f.corrections.length, 0);
  assert.deepEqual(f.calls, ['tutor', 'evaluator']);
  assert.deepEqual(f.events.slice(-4), ['validateCandidate', 'evaluate', 'validateReport', 'fallback']);
});

test('an expired execution starts no additional provider calls', async (context) => {
  const f = fixtures(context, { expireAfterGeneration: true });
  assert.deepEqual(await f.graph.execute(input),
    { status: 'ERROR', error: { code: 'BUDGET_EXHAUSTED', llmCode: 'BUDGET_EXHAUSTED' } });
  assert.deepEqual(f.events, ['generate', 'validateCandidate']);
  assert.deepEqual(f.calls, ['tutor']);
});

test('after correction, exhaustion blocks reevaluation and the prior report cannot authorize fallback', async (context) => {
  const logs = [];
  const f = fixtures(context, { maxTokens: 32, correctionUsage: true, reports: [reportWith('mixed')], onLog: entry => logs.push(entry) });
  assert.deepEqual(await f.graph.execute(input),
    { status: 'ERROR', error: { code: 'BUDGET_EXHAUSTED', llmCode: 'BUDGET_EXHAUSTED' } });
  assert.deepEqual(f.events, ['generate', 'validateCandidate', 'evaluate', 'validateReport',
    'planCorrection', 'correct', 'applyCorrection', 'validateCandidate']);
  assert.deepEqual(f.calls, ['tutor', 'evaluator', 'tutor']);
  assert.equal(f.evaluated.length, 1);
  const failure = logs.find(entry => entry.event === 'learning-path.correction-rejected');
  assert.deepEqual([failure.stage, failure.mode, failure.code], ['reevaluate', 'TARGETED', 'BUDGET_EXHAUSTED']);
});

test('unexpected failure while applying a correction preserves only the safe orchestration classification', async (context) => {
  const logs = [];
  const f = fixtures(context, { reports: [reportWith('mixed')], onLog: entry => logs.push(entry) });
  f.ports.validation.applyCorrection = () => { throw new Error('private payload'); };
  assert.deepEqual(await f.graph.execute(input), { status: 'ERROR', error: { code: 'ORCHESTRATION_FAILURE' } });
  const failure = logs.find(entry => entry.event === 'learning-path.correction-rejected');
  assert.deepEqual([failure.stage, failure.mode, failure.code], ['apply-replacements', 'TARGETED', 'ORCHESTRATION_FAILURE']);
  assert.doesNotMatch(JSON.stringify(logs), /private payload/);
  assert.deepEqual(f.calls, ['tutor', 'evaluator', 'tutor']);
});

test('a rejected reevaluation cannot reuse the previous report to authorize fallback', async (context) => {
  const stale = reportWith('mixed');
  const invalid = reportWith('feedback');
  invalid.rubricVersion = 'obsolete';
  const f = fixtures(context, { reports: [stale, invalid] });
  assert.deepEqual(await f.graph.execute(input), { status: 'ERROR', error: { code: 'INVALID_REPORT' } });
  assert.equal(f.calls.length, 4);
  assert.equal(f.corrections.length, 1);
  assert.ok(!f.events.includes('fallback'));
});

test('parallel graph executions keep separate state and budget instances', async (context) => {
  const f = fixtures(context);
  const other = { ...input, topic: 'Constantes' };
  const results = await Promise.all([f.graph.execute(input), f.graph.execute(other)]);
  assert.deepEqual(results.map(result => result.learningPath.conceptualPlan.concepts[0].concept),
    [input.topic, other.topic]);
  const perBudget = Map.groupBy(f.budgets, ([, budget]) => budget);
  assert.equal(perBudget.size, 2);
  for (const [budget, uses] of perBudget) {
    assert.deepEqual(uses.map(([agent]) => agent), ['tutor', 'evaluator']);
    assert.equal(budget.snapshot().calls, 2);
    assert.equal(budget.snapshot().accountedTokens, 12);
  }
});

test('a second structurally invalid candidate ends without evaluation or another correction', async (context) => {
  const f = fixtures(context, { invalidStructure: true });
  const validate = f.ports.validation.validateCandidate;
  f.ports.validation.validateCandidate = (...args) => {
    validate(...args);
    return { valid: false, diagnostics: ['persistent-structure'] };
  };
  assert.deepEqual(await f.graph.execute(input), { status: 'ERROR', error: { code: 'INVALID_CANDIDATE' } });
  assert.deepEqual(f.calls, ['tutor', 'tutor']);
  assert.deepEqual(f.events, ['generate', 'validateCandidate', 'planCorrection', 'correct', 'validateCandidate']);
  assert.equal(f.corrections.length, 1);
});

test('only LlmService consumes the single technical retry during graph execution', async (context) => {
  const f = fixtures(context, { transientFirstCall: true });
  assert.equal((await f.graph.execute(input)).status, 'APPROVED');
  assert.deepEqual(f.events, ['generate', 'validateCandidate', 'evaluate', 'validateReport']);
  assert.deepEqual(f.calls, ['tutor', 'tutor', 'evaluator']);
  const budget = f.budgets[0][1];
  assert.equal(budget.snapshot().calls, 2);
  assert.equal(budget.snapshot().retries, 1);
});

test('Evaluator INVALID_OUTPUT ends the execution without correction or fallback', async (context) => {
  const f = fixtures(context, { invalidEvaluator: true });
  assert.deepEqual(await f.graph.execute(input),
    { status: 'ERROR', error: { code: 'INVALID_REPORT', llmCode: 'INVALID_OUTPUT' } });
  assert.deepEqual(f.events, ['generate', 'validateCandidate', 'evaluate']);
  assert.deepEqual(f.calls, ['tutor', 'evaluator']);
});

test('fallback rejects a complete candidate with a changed correct answer', async (context) => {
  const logs = [];
  const f = fixtures(context, { reports: [reportWith('feedback')], onLog: entry => logs.push(entry) });
  f.ports.validation.applyFallback = (_input, candidate) => {
    candidate.questions[0].correctOptionId = 'B';
    return candidate;
  };

  assert.deepEqual(await f.graph.execute(input), { status: 'ERROR', error: { code: 'FALLBACK_REJECTED' } });
  const logged = logs.find(entry => entry.event === 'learning-path.evaluation-decision');
  assert.deepEqual([logged.stage, logged.decision, logged.reason, logged.affectedDistractors, logged.substitutedDistractors],
    ['fallback', 'REJECT', 'REPLACEMENTS_SCHEMA_OR_COUNT', 1, 0]);
});

test('fallback rejects unauthorized, duplicate, incomplete and extra replacement data', async (context) => {
  const replacement = optionId => ({ questionId: 'q1', optionId, feedback: 'Fallback simulado' });
  const cases = [
    { name: 'unreported distractor', replacements: [replacement('C')] },
    { name: 'correct option even if reported', failedSecondOption: 'A', replacements: [replacement('B'), replacement('A')] },
    { name: 'duplicate entry', failedSecondOption: 'C', replacements: [replacement('B'), replacement('B')] },
    { name: 'missing a reported target', failedSecondOption: 'C', replacements: [replacement('B')] },
    { name: 'fields beyond feedback', replacements: [{ ...replacement('B'), correctOptionId: 'B' }] },
  ];

  for (const { name, failedSecondOption, replacements } of cases) {
    await context.test(name, async (subtest) => {
      const initialReport = reportWith('mixed');
      const currentReport = reportWith('feedback');
      for (const report of [initialReport, currentReport]) {
        const passingCriteria = { ...report.feedbackChecks[0].criteria, indirectness: 1 };
        report.feedbackChecks.push({ questionId: 'q1', optionId: 'C', criteria: passingCriteria });
      }
      if (failedSecondOption) {
        const additionalIssue = { ...issue, optionId: failedSecondOption };
        if (failedSecondOption === 'A') {
          currentReport.feedbackChecks.push({ ...currentReport.feedbackChecks[0], optionId: 'A' });
        } else {
          currentReport.feedbackChecks[1].criteria.indirectness = 0;
        }
        currentReport.issues.push(additionalIssue);
      }

      const f = fixtures(subtest, { reports: [initialReport, currentReport] });
      const generate = f.ports.tutor.generate;
      f.ports.tutor.generate = async (...args) => {
        const candidate = await generate(...args);
        candidate.questions[0].options.push({
          id: 'C',
          text: 'La ubicación de la casilla.',
          possibleMisconception: 'Confunde posición y valor.',
          feedback: '¿Se movió la casilla?',
        });
        return candidate;
      };
      const correct = f.ports.tutor.correct;
      f.ports.tutor.correct = async (correction, ...args) => {
        const result = await correct(correction, ...args);
        result.questionReplacements[0].options.push(correction.candidate.questions[0].options[2]);
        return result;
      };
      f.ports.validation.applyFallback = (_input, _candidate, issues) => {
        f.events.push('fallback');
        issues.push({ ...issue, optionId: 'C' });
        return replacements;
      };

      assert.deepEqual(await f.graph.execute({ ...input, optionsPerQuestion: 3 }),
        { status: 'ERROR', error: { code: 'FALLBACK_REJECTED' } });
      assert.equal(f.events.at(-1), 'fallback');
      assert.equal(f.calls.length, 4);
    });
  }
});
