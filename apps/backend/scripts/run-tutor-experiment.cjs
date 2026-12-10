require('reflect-metadata');
const { createHash } = require('node:crypto');
const { mkdir, readFile, writeFile } = require('node:fs/promises');
const { resolve } = require('node:path');
const { NestFactory } = require('@nestjs/core');
const { AppModule } = require('../dist/app.module.js');
const { LlmBudget } = require('../dist/llm/llm-budget.js');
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

async function correctionFor(path, learningPathInput, fixtureHash) {
  let prior;
  try {
    prior = JSON.parse(await readFile(path, 'utf8'));
  } catch {
    throw new ExperimentInputError('T04 requiere un JSON legible generado por T01, T02 o T03.');
  }
  const parsed = learningPathCandidateSchema.safeParse(prior.output);
  if (prior.status !== 'COMPLETED' || prior.fixtureSha256 !== fixtureHash
      || !['T01', 'T02', 'T03'].includes(prior.scenario) || !parsed.success) {
    throw new ExperimentInputError('El JSON previo debe contener un recorrido del mismo material académico.');
  }

  const candidate = parsed.data;
  const question = candidate.questions[0];
  const correct = question.options.find(option => option.id === question.correctOptionId);
  const distractor = question.options.find(option => option.id !== question.correctOptionId);
  if (!correct || !distractor) throw new ExperimentInputError('La pregunta base no permite introducir el defecto.');
  distractor.feedback = correct.text;
  const target = { scope: 'FEEDBACK', questionId: question.id, optionId: distractor.id };
  return {
    mode: 'TARGETED',
    learningPathInput,
    candidate,
    authorizedTargets: [target],
    issues: [{
      ...target,
      criterion: 'indirectness',
      reason: 'Defecto introducido para el experimento: el feedback repite la respuesta correcta.',
      correctionInstruction: 'Sustituirlo por una pregunta indirecta relacionada con la posible confusión.',
    }],
  };
}

function structuralResult(output, input, correction) {
  if (correction) {
    const [target] = correction.authorizedTargets;
    const [replacement] = output.feedbackReplacements;
    return {
      schemaAccepted: true,
      exactTarget: output.feedbackReplacements.length === 1 && output.questionReplacements.length === 0
        && replacement?.questionId === target.questionId && replacement.optionId === target.optionId,
    };
  }
  return {
    schemaAccepted: true,
    questionCount: output.questions.length,
    optionsPerQuestion: output.questions.map(question => question.options.length),
    configuredCountsMatch: output.questions.length === input.questionCount
      && output.questions.every(question => question.options.length === input.optionsPerQuestion),
  };
}

async function main() {
  const cli = process.argv.slice(2);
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

  const correction = scenario === 'T04'
    ? await correctionFor(baselinePath ?? resolve(results, 'T01.json'), input.data, fixtureSha256)
    : null;
  // These settings apply to this process only. The application keeps its standard defaults.
  Object.assign(process.env, {
    LLM_TUTOR_MODEL: model,
    LLM_TUTOR_MAX_OUTPUT_TOKENS: String(maxOutputTokens),
    LLM_TUTOR_TIMEOUT_MS: String(timeoutMs),
  });
  const apiKey = new LlmConfig().anthropicKey();
  const attempts = captureDiagnostics ? [] : undefined;
  const resultDirectory = captureDiagnostics ? resolve(results, 'diagnostics') : results;
  const serialize = (value) => JSON.stringify(value, (_key, item) => typeof item === 'string'
    ? item.replaceAll(apiKey, '[REDACTED]').replace(/sk-ant-[a-zA-Z0-9_-]{8,}/g, '[REDACTED]')
    : item, 2);

  await mkdir(resultDirectory, { recursive: true, mode: 0o700 });
  const resultPath = resolve(resultDirectory, `${scenario}.json`);
  const record = { scenario, promptVersion, fixtureSha256, config, tariff, startedAt: new Date().toISOString() };
  try {
    await writeFile(resultPath, serialize({ ...record, status: 'STARTED' }), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code === 'EEXIST') throw new ExperimentInputError(`Ya existe evidencia para ${scenario}: ${resultPath}`);
    throw error;
  }

  let app;
  let budget;
  let outcome;
  try {
    app = await NestFactory.createApplicationContext(AppModule, { logger: false, abortOnError: false });
    const tutor = app.get(TutorAgent);
    // Reuse the same budget implementation with the time limit of this isolated experiment.
    budget = new LlmBudget(execution);
    const output = correction
      ? await tutor.correctLearningPath(correction, budget, attempts)
      : await tutor.generateLearningPath(input.data, budget, attempts);
    outcome = { status: 'COMPLETED', output, structure: structuralResult(output, input.data, correction) };
  } catch (error) {
    outcome = { status: 'ERROR', errorCode: error instanceof LlmError ? error.code : 'UNEXPECTED_ERROR' };
    process.exitCode = 1;
  } finally {
    const metrics = budget?.snapshot() ?? null;
    await writeFile(resultPath, serialize({
      ...record,
      ...outcome,
      finishedAt: new Date().toISOString(),
      metrics,
      estimatedReportedCostUsd: metrics && metrics.attemptsWithoutUsage < metrics.calls + metrics.retries
        ? estimateUsd(metrics.inputTokens, metrics.outputTokens)
        : null,
      controlledDefect: correction?.issues[0] ?? null,
      pedagogicalReview: 'PENDING_HUMAN_REVIEW',
      diagnostics: attempts ? { version: 1, attempts } : undefined,
    }) + '\n');
    await app?.close();
    console.log(`${scenario}: ${outcome.status}. Evidencia: ${resultPath}`);
  }
}

main().catch(error => {
  console.error(error instanceof ExperimentInputError || error instanceof LlmError
    ? error.message
    : 'El experimento no pudo completarse. Revisa el directorio de resultados.');
  process.exitCode = 1;
});
