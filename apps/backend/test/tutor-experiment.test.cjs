require('reflect-metadata');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { tutorWire } = require('../test-support/tutor-wire.cjs');

const backend = path.resolve(__dirname, '..');
const fixturePath = path.join(backend, 'experiments', 'fixtures', 'variables-fundamentos.md');
const runner = require('../scripts/run-tutor-experiment.cjs');
const { TUTOR_CORRECTION_PROMPT_VERSION } = require('../dist/tutoring/agents/tutor/prompts/tutor.prompt.js');

// ---- Child-process harness: runs the real runner with a mocked LLM provider (no paid calls). ----
if (process.env.TUTOR_EXPERIMENT_HARNESS) {
  const { MockLlmProvider } = require('../dist/llm/adapters/mock-llm.provider.js');
  const { LlmConfig } = require('../dist/llm/config/llm.config.js');
  const { LlmService } = require('../dist/llm/llm.service.js');
  const { TutorAgent } = require('../dist/tutoring/agents/tutor/tutor.agent.js');
  const config = JSON.parse(process.env.HARNESS_CONFIG);
  const stats = { createTutorCalls: 0, providerCalls: 0 };
  const env = {
    LLM_TUTOR_MODEL: 'claude-fixture',
    LLM_TUTOR_MAX_OUTPUT_TOKENS: '10',
    LLM_TUTOR_TIMEOUT_MS: '5000',
    LLM_EXECUTION_MAX_TOKENS: '1000',
    LLM_EVALUATOR_MODEL: 'claude-evaluator-fixture',
    LLM_EVALUATOR_MAX_OUTPUT_TOKENS: '10',
  };
  const createTutor = async () => {
    stats.createTutorCalls++;
    const provider = new MockLlmProvider(async () => {
      stats.providerCalls++;
      if (config.throwError) throw new Error('provider unavailable');
      return { output: tutorWire(config.response), usage: { inputTokens: 4, outputTokens: 6 } };
    });
    return { tutor: new TutorAgent(new LlmService(provider, new LlmConfig(env))), close: async () => {} };
  };
  runner.runCli(config.argv, {
    resultsRoot: config.resultsRoot,
    apiKey: () => 'sk-ant-test-key-0000000000',
    createTutor,
  }).then(() => fs.writeFileSync(config.statsPath, JSON.stringify(stats)));
  return;
}

// ---- Test helpers ----
const sha256 = value => createHash('sha256').update(value).digest('hex');
const fixtureHash = sha256(fs.readFileSync(fixturePath, 'utf8'));

function makeCandidate(questionCount = 6, optionCount = 4, correct = 'A') {
  const ids = ['A', 'B', 'C', 'D', 'E', 'F'].slice(0, optionCount);
  return {
    conceptualPlan: {
      prioritizationRationale: 'Prioriza variables.',
      concepts: [{ id: 'c1', concept: 'Variable', objective: 'Usar variables' }],
    },
    narrativeContext: {
      title: 'Partido', description: 'Un partido de fútbol.',
      mappings: [{ academicConcept: 'Variable', narrativeElement: 'Marcador' }], limitations: [],
    },
    questions: Array.from({ length: questionCount }, (_, index) => ({
      id: `Q${index + 1}`,
      conceptIds: ['c1'],
      statement: `Pregunta ${index + 1}`,
      options: ids.map(id => (id === correct
        ? { id, text: `Correcta ${index + 1}` }
        : {
          id, text: `Opción ${id}${index + 1}`,
          possibleMisconception: `Confusión ${id}${index + 1}`, feedback: `¿Qué ocurre con ${id}${index + 1}?`,
        })),
      correctOptionId: correct,
      academicJustification: 'Justificación.',
      sourceIds: ['variables-001'],
    })),
  };
}

const correctionOutput = questionReplacements => ({ questionReplacements });

function replacement(questionId, optionId, candidate = makeCandidate()) {
  const question = structuredClone(candidate.questions.find(item => item.id === questionId));
  question.options.find(option => option.id === optionId).feedback = '¿Qué relación se conserva?';
  return question;
}

function execute(context, { scenario, response, throwError = false, baseline, extraFiles = {} }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tutor-exp-'));
  context.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const argv = [scenario, fixturePath];
  if (baseline) {
    const baselinePath = path.join(dir, 'baseline.json');
    fs.writeFileSync(baselinePath, JSON.stringify(baseline));
    argv.push(baselinePath);
  }
  for (const [name, content] of Object.entries(extraFiles)) fs.writeFileSync(path.join(dir, name), content);
  argv.push('--run');
  const statsPath = path.join(dir, 'stats.json');
  const child = spawnSync(process.execPath, [__filename], {
    cwd: backend,
    encoding: 'utf8',
    env: {
      ...process.env,
      TUTOR_EXPERIMENT_HARNESS: '1',
      HARNESS_CONFIG: JSON.stringify({ argv, resultsRoot: dir, response, throwError, statsPath }),
    },
  });
  const resultName = scenario === 'T04' ? `${scenario}-${TUTOR_CORRECTION_PROMPT_VERSION}.json` : `${scenario}.json`;
  const resultPath = path.join(dir, resultName);
  return {
    dir,
    child,
    exitCode: child.status,
    result: fs.existsSync(resultPath) ? JSON.parse(fs.readFileSync(resultPath, 'utf8')) : null,
    stats: fs.existsSync(statsPath) ? JSON.parse(fs.readFileSync(statsPath, 'utf8')) : null,
  };
}

const baselineOf = (output, scenario = 'T01') => ({ scenario, status: 'COMPLETED', fixtureSha256: fixtureHash, output });
const sortCandidateOptions = ({ questions, ...candidate }) => ({
  ...candidate,
  questions: questions.map(question => ({
    ...question, options: [...question.options].sort((a, b) => a.id.localeCompare(b.id)),
  })),
});

// ---- Regression tests ----
test('T01 with 1 question and 2 options keeps the JSON, ends FAILED and exits non-zero', (context) => {
  const response = makeCandidate(1, 2);
  const { exitCode, result } = execute(context, { scenario: 'T01', response });
  assert.notEqual(exitCode, 0);
  assert.equal(exitCode, runner.EXIT.FAILED);
  assert.equal(result.status, 'FAILED');
  assert.deepEqual(sortCandidateOptions(result.output), response);
  assert.equal(result.structure.schemaAccepted, true);
  assert.equal(result.structure.configuredCountsMatch, false);
  assert.deepEqual(result.validation.counts.expected, { questionCount: 6, optionsPerQuestion: 4 });
  assert.deepEqual(result.validation.counts.actual, { questionCount: 1, optionsPerQuestion: [2] });
  assert.equal(result.failure.stage, 'ASSERTIONS');
  assert.ok(result.failure.reasons.includes('CONFIGURED_COUNTS_MISMATCH'));
  assert.deepEqual(result.inputValidation.passed, true);
  assert.ok(result.reproduction.argv.includes('T01'));
});

test('T01 with exactly 6 questions and 4 options is COMPLETED with exit code 0', (context) => {
  const { exitCode, result } = execute(context, { scenario: 'T01', response: makeCandidate() });
  assert.equal(exitCode, 0);
  assert.equal(result.status, 'COMPLETED');
  assert.equal(result.structure.configuredCountsMatch, true);
  assert.equal(result.failure, null);
});

for (const [label, questions, options] of [['3 options', 6, 3], ['5 questions', 5, 4]]) {
  test(`T04 rejects a base with ${label} before invoking the provider`, (context) => {
    const { exitCode, result, stats } = execute(context, {
      scenario: 'T04', response: correctionOutput([replacement('Q1', 'B')]),
      baseline: baselineOf(makeCandidate(questions, options)),
    });
    assert.equal(exitCode, runner.EXIT.FAILED);
    assert.equal(result.status, 'FAILED');
    assert.equal(result.failure.stage, 'INPUT_VALIDATION');
    assert.deepEqual(result.failure.reasons, ['BASELINE_COUNTS_MISMATCH']);
    assert.equal(result.inputValidation.passed, false);
    assert.equal(stats.createTutorCalls, 0);
    assert.equal(stats.providerCalls, 0);
    assert.equal(result.output, null);
  });
}

test('T04 expecting Q1 rejects a complete replacement for Q2', (context) => {
  const response = correctionOutput([replacement('Q2', 'B')]);
  const { exitCode, result } = execute(context, { scenario: 'T04', response, baseline: baselineOf(makeCandidate()) });
  assert.equal(exitCode, runner.EXIT.FAILED);
  assert.equal(result.status, 'FAILED');
  assert.equal(result.structure.schemaAccepted, true);
  assert.equal(result.structure.exactTarget, false);
  assert.deepEqual(result.output, response);
  assert.deepEqual([result.controlledDefect.questionId, result.controlledDefect.optionId], ['Q1', 'B']);
  assert.deepEqual(result.validation.target.expected, ['Q1']);
  assert.deepEqual(result.validation.target.missing, ['Q1']);
  assert.deepEqual(result.validation.target.extra, ['Q2']);
  assert.ok(result.failure.reasons.includes('INEXACT_TARGET'));
  assert.ok(result.reproduction.baselineSha256);
});

test('T04 accepts the authorized question with the injected feedback replaced', (context) => {
  const historical = JSON.stringify({ status: 'COMPLETED', promptVersion: 'TutorCorrectionPrompt-v2' });
  const { exitCode, result, dir } = execute(context, {
    scenario: 'T04', response: correctionOutput([replacement('Q1', 'B')]), baseline: baselineOf(makeCandidate()),
    extraFiles: { 'T04.json': historical },
  });
  assert.equal(exitCode, 0);
  assert.equal(result.status, 'COMPLETED');
  assert.equal(result.structure.exactTarget, true);
  assert.equal(result.structure.configuredCountsMatch, true);
  assert.equal(result.failure, null);
  assert.equal(fs.readFileSync(path.join(dir, 'T04.json'), 'utf8'), historical);
});

test('T04 uses each fixture to identify the affected distractor within the question', (context) => {
  const candidate = makeCandidate(6, 4, 'B');
  const baseline = baselineOf(candidate);
  const ok = execute(context, { scenario: 'T04', response: correctionOutput([replacement('Q1', 'A', candidate)]), baseline });
  assert.equal(ok.exitCode, 0);
  assert.deepEqual([ok.result.controlledDefect.questionId, ok.result.controlledDefect.optionId], ['Q1', 'A']);
  const notFixed = replacement('Q1', 'C', candidate);
  notFixed.options[0].feedback = candidate.questions[0].options[1].text;
  const wrong = execute(context, { scenario: 'T04', response: correctionOutput([notFixed]), baseline });
  assert.equal(wrong.result.status, 'FAILED');
  assert.equal(wrong.result.structure.exactTarget, true);
  assert.deepEqual(wrong.result.failure.reasons, ['CONTROLLED_FEEDBACK_NOT_REPLACED']);
});

test('a Zod-valid response that breaks an experimental assertion is never COMPLETED', (context) => {
  const uneven = makeCandidate();
  uneven.questions[2].options.pop();
  const first = replacement('Q1', 'B');
  const cases = [
    { scenario: 'T01', response: uneven },
    { scenario: 'T04', response: correctionOutput([first, first]) },
    { scenario: 'T04', response: correctionOutput([first, replacement('Q2', 'B')]) },
    { scenario: 'T04', response: correctionOutput([replacement('Q2', 'B')]) },
    { scenario: 'T04', response: correctionOutput([]) },
    { scenario: 'T04', response: correctionOutput([replacement('Q1', 'B', makeCandidate(1, 3))]) },
  ];
  for (const item of cases) {
    const { exitCode, result } = execute(context, { ...item, baseline: item.scenario === 'T04' ? baselineOf(makeCandidate()) : undefined });
    assert.equal(result.structure.schemaAccepted, true, JSON.stringify(item.response).slice(0, 80));
    assert.equal(result.status, 'FAILED', JSON.stringify(item.response).slice(0, 120));
    assert.equal(exitCode, runner.EXIT.FAILED);
    if (item.scenario === 'T01') {
      assert.deepEqual(sortCandidateOptions(result.output), item.response);
    } else {
      assert.deepEqual(result.output, item.response);
    }
  }
});

test('technical failures remain ERROR and differ from assertion failures', (context) => {
  const provider = execute(context, { scenario: 'T01', throwError: true });
  assert.equal(provider.exitCode, runner.EXIT.ERROR);
  assert.equal(provider.result.status, 'ERROR');
  assert.equal(provider.result.failure.stage, 'EXECUTION');
  assert.equal(provider.result.output, undefined);

  const invalid = execute(context, { scenario: 'T01', response: {} });
  assert.equal(invalid.exitCode, runner.EXIT.ERROR);
  assert.equal(invalid.result.status, 'ERROR');
  assert.equal(invalid.result.errorCode, 'INVALID_OUTPUT');
  assert.notEqual(runner.EXIT.ERROR, runner.EXIT.FAILED);
});

test('existing evidence is never overwritten', (context) => {
  const original = JSON.stringify({ historical: true });
  const { exitCode, result, stats } = execute(context, {
    scenario: 'T01', response: makeCandidate(), extraFiles: { 'T01.json': original },
  });
  assert.equal(exitCode, runner.EXIT.ERROR);
  assert.deepEqual(result, { historical: true });
  assert.equal(stats.createTutorCalls, 0);
});

test('validateExactTarget rejects missing, additional and duplicate question IDs', () => {
  const first = replacement('Q1', 'B');
  const second = replacement('Q2', 'B');
  assert.equal(runner.validateExactTarget(correctionOutput([first]), ['Q1']).exactTarget, true);
  const wrong = runner.validateExactTarget(correctionOutput([second]), ['Q1']);
  assert.deepEqual([wrong.exactTarget, wrong.missing, wrong.extra], [false, ['Q1'], ['Q2']]);
  const dup = runner.validateExactTarget(correctionOutput([first, first]), ['Q1']);
  assert.deepEqual([dup.exactTarget, dup.duplicates], [false, ['Q1']]);
});

test('T04 compares the question ID exactly, including embedded slashes', (context) => {
  const candidate = makeCandidate();
  candidate.questions[0].id = 'Q/1';
  const response = correctionOutput([replacement('Q1', 'B')]);
  const { exitCode, result } = execute(context, { scenario: 'T04', response, baseline: baselineOf(candidate) });
  assert.equal(exitCode, runner.EXIT.FAILED);
  assert.equal(result.status, 'FAILED');
  assert.equal(result.structure.schemaAccepted, true);
  assert.deepEqual(result.authorizedQuestionIds, ['Q/1']);
  assert.deepEqual(result.validation.target.missing, ['Q/1']);
  assert.deepEqual(result.validation.target.extra, ['Q1']);
  assert.ok(result.failure.reasons.includes('INEXACT_TARGET'));
});

test('validateConfiguredCounts reports expected and actual quantities', () => {
  const input = { questionCount: 6, optionsPerQuestion: 4 };
  assert.equal(runner.validateConfiguredCounts(makeCandidate().questions, input).passed, true);
  const result = runner.validateConfiguredCounts(makeCandidate(1, 2).questions, input);
  assert.equal(result.passed, false);
  assert.deepEqual(result.mismatches, [{ questionId: 'Q1', index: 0, expectedOptions: 4, actualOptions: 2 }]);
});
