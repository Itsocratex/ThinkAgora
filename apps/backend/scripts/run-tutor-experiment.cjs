require('reflect-metadata');
const { createHash } = require('node:crypto');
const { mkdir, readFile, writeFile } = require('node:fs/promises');
const { resolve } = require('node:path');
const { LlmBudget } = require('../dist/llm/llm-budget.js');
const { writeInvalidOutputArtifacts } = require('../dist/llm/invalid-output-artifact.js');
const { LlmConfig } = require('../dist/llm/config/llm.config.js');
const { LlmError } = require('../dist/llm/llm-error.js');
const { TutorAgent } = require('../dist/tutoring/agents/tutor/tutor.agent.js');
const {
  TUTOR_CORRECTION_PROMPT_VERSION,
  TUTOR_PROMPT_VERSION,
} = require('../dist/tutoring/agents/tutor/prompts/tutor.prompt.js');
const {
  learningPathCandidateSchema,
  learningPathInputSchema,
} = require('../dist/tutoring/graphs/learning-path/learning-path.contracts.js');

const model = 'claude-sonnet-4-6';
const maxOutputTokens = 8192;
const defaultTimeoutMs = 60_000;
const execution = { maxTokens: 60_000, timeoutMs: 180_000 };
const tariff = {
  inputUsdPerMillion: 3,
  outputUsdPerMillion: 15,
  source: 'https://platform.claude.com/docs/en/models/sonnet-4-6/overview',
  checkedOn: '2026-12-10',
};
const fixture = 'experiments/fixtures/variables-fundamentos.md';
const results = 'experiments/results/tutor-v1';

// COMPLETED: every assertion passed. FAILED: a response (or input) was obtained but breaks an
// experimental condition. ERROR: technical failure (provider, budget, invalid output, usage).
const EXIT = { COMPLETED: 0, ERROR: 1, FAILED: 2 };

class ExperimentInputError extends Error {}

function estimateUsd(inputTokens, outputTokens) {
  return (inputTokens * tariff.inputUsdPerMillion + outputTokens * tariff.outputUsdPerMillion) / 1_000_000;
}

async function loadSource(path) {
  try {
    return await readFile(path, 'utf8');
  } catch {
    throw new ExperimentInputError(`No se pudo leer ${path}. Usa el Markdown académico original de Variables.`);
  }
}

function validateConfiguredCounts(questions, input) {
  const mismatches = questions
    .map((question, index) => ({
      questionId: question.id, index, expectedOptions: input.optionsPerQuestion, actualOptions: question.options.length,
    }))
    .filter(item => item.actualOptions !== item.expectedOptions);
  return {
    passed: questions.length === input.questionCount && mismatches.length === 0,
    expected: { questionCount: input.questionCount, optionsPerQuestion: input.optionsPerQuestion },
    actual: { questionCount: questions.length, optionsPerQuestion: questions.map(question => question.options.length) },
    mismatches,
  };
}

// The authorized IDs come from the controlled defect, never from the response.
function validateExactTarget(output, authorizedQuestionIds) {
  const expected = [...authorizedQuestionIds];
  const actual = output.questionReplacements.map(question => question.id);
  const authorized = new Set(expected);
  const counts = new Map();
  for (const id of actual) counts.set(id, (counts.get(id) ?? 0) + 1);
  const missing = expected.filter(id => !counts.has(id));
  const extra = [...counts.keys()].filter(id => !authorized.has(id));
  const duplicates = [...counts].filter(([, count]) => count > 1).map(([id]) => id);
  return {
    exactTarget: missing.length === 0 && extra.length === 0 && duplicates.length === 0,
    expected, actual, missing, extra, duplicates,
  };
}

function validateBaseline(prior, learningPathInput, fixtureHash) {
  const parsed = learningPathCandidateSchema.safeParse(prior?.output);
  if (prior?.status !== 'COMPLETED' || prior.fixtureSha256 !== fixtureHash
      || !['T01', 'T02', 'T03'].includes(prior.scenario) || !parsed.success) {
    throw new ExperimentInputError('El JSON previo debe contener un recorrido del mismo material académico.');
  }
  const candidate = parsed.data;
  const counts = validateConfiguredCounts(candidate.questions, learningPathInput);
  const checks = [
    { name: 'BASELINE_PROVENANCE', passed: true },
    { name: 'BASELINE_SCHEMA', passed: true },
    { name: 'BASELINE_CONFIGURED_COUNTS', passed: counts.passed, detail: counts },
  ];
  if (!counts.passed) return { inputValidation: { passed: false, checks }, correction: null };

  const question = candidate.questions[0];
  const correct = question.options.find(option => option.id === question.correctOptionId);
  const distractor = question.options.find(option => option.id !== question.correctOptionId);
  if (!correct || !distractor) throw new ExperimentInputError('La pregunta base no permite introducir el defecto.');
  distractor.feedback = correct.text;
  const target = { scope: 'FEEDBACK', questionId: question.id, optionId: distractor.id };
  return {
    inputValidation: { passed: true, checks },
    correction: {
      mode: 'TARGETED',
      learningPathInput,
      candidate,
      authorizedQuestionIds: [question.id],
      issues: [{
        ...target,
        criterion: 'indirectness',
        reason: 'Defecto introducido para el experimento: el feedback repite la respuesta correcta.',
        correctionInstruction: 'Sustituirlo por una pregunta indirecta relacionada con la posible confusión.',
      }],
    },
  };
}

async function correctionFor(path, learningPathInput, fixtureHash) {
  let raw;
  let prior;
  try {
    raw = await readFile(path, 'utf8');
    prior = JSON.parse(raw);
  } catch {
    throw new ExperimentInputError('T04 requiere un JSON legible generado por T01, T02 o T03.');
  }
  return { ...validateBaseline(prior, learningPathInput, fixtureHash), baseline: { path, sha256: createHash('sha256').update(raw).digest('hex') } };
}

// Evaluates every mandatory assertion of a received response. `schemaAccepted` alone is never success.
function assess(output, input, correction) {
  const failures = [];
  const validation = { counts: null, target: null };
  let structure;
  if (correction) {
    const replacements = output.questionReplacements.map(question => ({ ...question }));
    const replacementCounts = {
      passed: replacements.every(question => question.options.length === input.optionsPerQuestion),
      expected: { optionsPerQuestion: input.optionsPerQuestion },
      actual: { optionsPerQuestion: replacements.map(question => ({ questionId: question.id, options: question.options.length })) },
    };
    validation.counts = { baseline: validateConfiguredCounts(correction.candidate.questions, input), replacements: replacementCounts };
    validation.target = validateExactTarget(output, correction.authorizedQuestionIds);
    const configuredCountsMatch = validation.counts.baseline.passed && replacementCounts.passed;
    structure = { schemaAccepted: true, configuredCountsMatch, exactTarget: validation.target.exactTarget };
    if (!configuredCountsMatch) failures.push({ reason: 'CONFIGURED_COUNTS_MISMATCH', detail: validation.counts });
    if (!validation.target.exactTarget) {
      failures.push({ reason: 'INEXACT_TARGET', detail: validation.target });
    } else {
      const { questionId, optionId } = correction.issues[0];
      const question = replacements.find(item => item.id === questionId);
      const before = correction.candidate.questions.find(item => item.id === questionId);
      const option = question.options.find(item => item.id === optionId);
      const injectedFeedback = before.options.find(item => item.id === optionId).feedback;
      if (!option?.feedback || option.id === question.correctOptionId || option.feedback.trim() === injectedFeedback.trim()) {
        failures.push({ reason: 'CONTROLLED_FEEDBACK_NOT_REPLACED' });
      }
    }
  } else {
    validation.counts = validateConfiguredCounts(output.questions, input);
    structure = {
      schemaAccepted: true,
      questionCount: output.questions.length,
      optionsPerQuestion: output.questions.map(question => question.options.length),
      configuredCountsMatch: validation.counts.passed,
    };
    if (!validation.counts.passed) failures.push({ reason: 'CONFIGURED_COUNTS_MISMATCH', detail: validation.counts });
  }
  return { structure, validation, failures };
}

async function createTutorWithNest({ timeoutMs }) {
  const { NestFactory } = require('@nestjs/core');
  const { AppModule } = require('../dist/app.module.js');
  // These settings apply to this process only. The application keeps its standard defaults.
  Object.assign(process.env, {
    LLM_TUTOR_MODEL: model,
    LLM_TUTOR_MAX_OUTPUT_TOKENS: String(maxOutputTokens),
    LLM_TUTOR_TIMEOUT_MS: String(timeoutMs),
  });
  const app = await NestFactory.createApplicationContext(AppModule, { logger: false, abortOnError: false });
  return { tutor: app.get(TutorAgent), close: () => app.close() };
}

const defaultDeps = {
  resultsRoot: results,
  apiKey: () => new LlmConfig().anthropicKey(),
  createTutor: createTutorWithNest,
};

async function main(argv = process.argv.slice(2), overrides = {}) {
  const deps = { ...defaultDeps, ...overrides };
  const cli = argv;
  const captureDiagnostics = cli.includes('--diagnostics');
  const args = cli.filter(argument => argument !== '--run' && argument !== '--diagnostics');
  const [scenario, sourcePath = fixture, baselinePath] = args;
  if (!['T01', 'T02', 'T03', 'T04'].includes(scenario) || args.length > 3 || (baselinePath && scenario !== 'T04')) {
    throw new ExperimentInputError('Uso: npm run experiment:tutor -- T01|T02|T03|T04 [material.md] [resultado-base.json] [--diagnostics] [--run]');
  }
  const run = cli.includes('--run');
  const content = await loadSource(sourcePath);
  const input = learningPathInputSchema.safeParse({
    subject: 'Introducción a la programación',
    topic: 'Variables',
    phase: 'FUNDAMENTALS',
    learningObjective: 'Comprender cómo se representan y manipulan datos mediante variables.',
    academicContext: { sources: [{ sourceId: 'variables-001', content }] },
    narrativeTheme: 'Fútbol',
    questionCount: 6,
    optionsPerQuestion: 4,
  });
  if (!input.success) throw new ExperimentInputError('El material está vacío o la entrada experimental es inválida.');

  const fixtureSha256 = createHash('sha256').update(content).digest('hex');
  const promptVersion = scenario === 'T04' ? TUTOR_CORRECTION_PROMPT_VERSION : TUTOR_PROMPT_VERSION;
  const timeoutMs = scenario === 'T03' ? 120_000 : defaultTimeoutMs;
  const config = { model, maxOutputTokens, timeoutMs, execution };
  const estimate = {
    maxOutputTokensPerAttempt: maxOutputTokens,
    outputUsdPerAttemptAtLimit: estimateUsd(0, maxOutputTokens),
    inputUsdPerThousandTokens: estimateUsd(1000, 0),
    technicalRetryCanAddOneAttempt: true,
  };
  if (!run) {
    console.log(JSON.stringify({ scenario, promptVersion, fixtureSha256, config, tariff, estimate, captureDiagnostics, paidCall: false }, null, 2));
    return;
  }

  let correction = null;
  let baseline = null;
  let inputValidation = { passed: true, checks: [{ name: 'LEARNING_PATH_INPUT_SCHEMA', passed: true }] };
  if (scenario === 'T04') {
    const prepared = await correctionFor(baselinePath ?? resolve(deps.resultsRoot, 'T01.json'), input.data, fixtureSha256);
    ({ correction, baseline, inputValidation } = prepared);
  }

  const apiKey = deps.apiKey();
  const attempts = captureDiagnostics ? [] : undefined;
  const resultDirectory = captureDiagnostics ? resolve(deps.resultsRoot, 'diagnostics') : deps.resultsRoot;
  const serialize = (value) => JSON.stringify(value, (_key, item) => typeof item === 'string'
    ? item.replaceAll(apiKey, '[REDACTED]').replace(/sk-ant-[a-zA-Z0-9_-]{8,}/g, '[REDACTED]')
    : item, 2);

  await mkdir(resultDirectory, { recursive: true, mode: 0o700 });
  const resultName = scenario === 'T04' ? `${scenario}-${promptVersion}.json` : `${scenario}.json`;
  const resultPath = resolve(resultDirectory, resultName);
  const record = { scenario, promptVersion, fixtureSha256, config, tariff, startedAt: new Date().toISOString() };
  try {
    await writeFile(resultPath, serialize({ ...record, status: 'STARTED' }), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code === 'EEXIST') throw new ExperimentInputError(`Ya existe evidencia para ${scenario}: ${resultPath}`);
    throw error;
  }

  let session;
  let budget;
  let outcome;
  try {
    if (!inputValidation.passed) {
      outcome = {
        status: 'FAILED',
        output: null,
        providerCalls: 0,
        structure: { schemaAccepted: false, configuredCountsMatch: false, exactTarget: false },
        validation: {},
        failure: {
          stage: 'INPUT_VALIDATION',
          reasons: ['BASELINE_COUNTS_MISMATCH'],
          detail: inputValidation.checks.filter(check => !check.passed),
        },
      };
    } else {
      session = await deps.createTutor({ timeoutMs });
      // Reuse the same budget implementation with the time limit of this isolated experiment.
      budget = new LlmBudget(execution, false, captureDiagnostics ? [content] : undefined);
      const output = correction
        ? await session.tutor.correctLearningPath(correction, budget, attempts)
        : await session.tutor.generateLearningPath(input.data, budget, attempts);
      const { structure, validation, failures } = assess(output, input.data, correction);
      outcome = {
        status: failures.length ? 'FAILED' : 'COMPLETED',
        output,
        structure,
        validation,
        failure: failures.length
          ? { stage: 'ASSERTIONS', reasons: failures.map(item => item.reason), detail: failures }
          : null,
      };
    }
  } catch (error) {
    const errorCode = error instanceof LlmError ? error.code : 'UNEXPECTED_ERROR';
    outcome = { status: 'ERROR', errorCode, failure: { stage: 'EXECUTION', reasons: [errorCode] } };
  } finally {
    const metrics = budget?.snapshot() ?? null;
    let invalidOutputDirectory;
    let failedInvalidOutputAttempts;
    if (budget?.invalidOutputs?.length) {
      try {
        const directory = resolve(resultDirectory, budget.executionId);
        await mkdir(directory, { mode: 0o700 });
        invalidOutputDirectory = budget.executionId;
        failedInvalidOutputAttempts = await writeInvalidOutputArtifacts(directory, budget.invalidOutputs);
      } catch {
        failedInvalidOutputAttempts = budget.invalidOutputs.map(({ attempt }) => attempt);
      }
    }
    await writeFile(resultPath, serialize({
      ...record,
      ...outcome,
      finishedAt: new Date().toISOString(),
      inputValidation,
      metrics,
      estimatedReportedCostUsd: metrics && metrics.attemptsWithoutUsage < metrics.calls + metrics.retries
        ? estimateUsd(metrics.inputTokens, metrics.outputTokens)
        : null,
      controlledDefect: correction?.issues[0] ?? null,
      authorizedQuestionIds: correction?.authorizedQuestionIds ?? null,
      reproduction: {
        argv,
        sourcePath,
        baselinePath: baseline?.path ?? null,
        baselineSha256: baseline?.sha256 ?? null,
      },
      pedagogicalReview: 'PENDING_HUMAN_REVIEW',
      diagnostics: attempts ? { version: 1, attempts, invalidOutputDirectory, failedInvalidOutputAttempts } : undefined,
    }) + '\n');
    await session?.close();
    console.log(`${scenario}: ${outcome.status}. Evidencia: ${resultPath}`);
  }
  // The artifact is written before the exit code is set; process.exit is never called.
  process.exitCode = EXIT[outcome.status];
}

async function runCli(argv = process.argv.slice(2), overrides = {}) {
  try {
    await main(argv, overrides);
  } catch (error) {
    console.error(error instanceof ExperimentInputError || error instanceof LlmError
      ? error.message
      : 'El experimento no pudo completarse. Revisa el directorio de resultados.');
    process.exitCode = EXIT.ERROR;
  }
}

if (require.main === module) runCli();

module.exports = {
  EXIT, ExperimentInputError, main, runCli, validateBaseline, validateConfiguredCounts, validateExactTarget,
  tariff, estimateUsd,
};
