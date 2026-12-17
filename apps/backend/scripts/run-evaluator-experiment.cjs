require('reflect-metadata');
const { createHash, randomBytes } = require('node:crypto');
const { mkdir, readdir, readFile, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { NestFactory } = require('@nestjs/core');
const { Test } = require('@nestjs/testing');

const { AppModule } = require('../dist/app.module.js');
const { CatalogService } = require('../dist/catalog/catalog.service.js');
const { MockLlmProvider } = require('../dist/llm/adapters/mock-llm.provider.js');
const { LlmBudget } = require('../dist/llm/llm-budget.js');
const { writeInvalidOutputArtifacts } = require('../dist/llm/invalid-output-artifact.js');
const { LlmConfig } = require('../dist/llm/config/llm.config.js');
const { LlmError } = require('../dist/llm/llm-error.js');
const { LLM_PROVIDER } = require('../dist/llm/interfaces/llm-provider.js');
const { LlmService } = require('../dist/llm/llm.service.js');
const { EvaluatorAgent } = require('../dist/tutoring/agents/evaluator/evaluator.agent.js');
const { EvaluatorInputError, validateEvaluationInput } = require('../dist/tutoring/agents/evaluator/evaluator.input.js');
const { EVALUATOR_PROMPT_VERSION } = require('../dist/tutoring/agents/evaluator/prompts/evaluator.prompt.js');
const { TutorAgent } = require('../dist/tutoring/agents/tutor/tutor.agent.js');
const { TUTOR_PROMPT_VERSION, TUTOR_CORRECTION_PROMPT_VERSION } = require('../dist/tutoring/agents/tutor/prompts/tutor.prompt.js');
const { LearningPathGraph } = require('../dist/tutoring/graphs/learning-path/learning-path.graph.js');
const { LearningPathValidator } = require('../dist/tutoring/validators/learning-path.validator.js');
const { tariff, estimateUsd } = require('./run-tutor-experiment.cjs');
const calibration = require('../experiments/fixtures/evaluator-calibration-length.json');
const {
  FEEDBACK_CRITERIA,
  GLOBAL_CRITERIA,
  QUESTION_CRITERIA,
  RUBRIC_VERSION,
  evaluationResultSchema,
  EVALUATION_REPORT_VERSION,
  learningPathCandidateSchema,
  learningPathInputSchema,
} = require('../dist/tutoring/graphs/learning-path/learning-path.contracts.js');
const { TutoringModule } = require('../dist/tutoring/tutoring.module.js');
const {
  findEvaluationReportViolations,
  fullEvaluationScope,
  validateEvaluationReport,
} = require('../dist/tutoring/validators/evaluation-report.validator.js');

const EXIT = { COMPLETED: 0, ERROR: 1, FAILED: 2 };
const MAX_SCENARIOS_CAP = 5;
const MAX_RUNS_CAP = 3;
const MAX_LIVE_TOTAL_RUNS = 3;
const DEFAULT_EXPERIMENTAL_EXECUTION_TIMEOUT_MS = 240_000;

const BACKEND_ROOT = path.resolve(__dirname, '..');
const DEFAULT_SCENARIOS_PATH = path.join(BACKEND_ROOT, 'experiments', 'fixtures', 'evaluator-scenarios.json');
const DEFAULT_ARTIFACTS_ROOT = path.join(BACKEND_ROOT, '.artifacts', 'evaluator-experiments');

const DEFAULT_SIMULATED_ENV = {
  LLM_TUTOR_MODEL: 'claude-simulated-tutor',
  LLM_TUTOR_MAX_OUTPUT_TOKENS: '2048',
  LLM_TUTOR_TIMEOUT_MS: '10000',
  LLM_EVALUATOR_MODEL: 'claude-simulated-evaluator',
  LLM_EVALUATOR_MAX_OUTPUT_TOKENS: '2048',
  LLM_EVALUATOR_TIMEOUT_MS: '10000',
  LLM_EXECUTION_MAX_TOKENS: '30000',
  LLM_EXECUTION_TIMEOUT_MS: '60000',
};

const ARTIFACT_FILES = [
  'input.json',
  'tutor-output.json',
  'evaluator-input.json',
  'evaluator-output.json',
  'backend-validation.json',
  'execution-trace.json',
  'summary.json',
];

class ExperimentUsageError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ExperimentUsageError';
    this.code = code;
  }
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] !== undefined) sorted[key] = canonicalize(value[key]);
    }
    return sorted;
  }
  return value;
}

function canonicalJson(value) {
  return JSON.stringify(canonicalize(value));
}

function sha256(value) {
  const text = typeof value === 'string' ? value : canonicalJson(value);
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function unescapeXml(text) {
  return text
    .replaceAll('&apos;', "'")
    .replaceAll('&quot;', '"')
    .replaceAll('&gt;', '>')
    .replaceAll('&lt;', '<')
    .replaceAll('&amp;', '&');
}

function redactString(input, secrets = []) {
  let result = input;
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.trim().length >= 6) {
      result = result.replaceAll(secret.trim(), '[REDACTED]');
    }
  }
  return result
    .replace(/sk-ant-[a-zA-Z0-9_-]{8,}/g, '[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [REDACTED]')
    .replace(/("?x-api-key"?\s*[:=]\s*"?)[^"\s,}\r\n]+/gi, '$1[REDACTED]')
    .replace(/("?authorization"?\s*[:=]\s*"?)[^"\r\n,}]+/gi, '$1[REDACTED]');
}

function sanitizeValue(value, secrets = []) {
  if (typeof value === 'string') return redactString(value, secrets);
  if (Array.isArray(value)) return value.map(item => sanitizeValue(item, secrets));
  if (value && typeof value === 'object') {
    const cleaned = {};
    for (const [key, item] of Object.entries(value)) {
      if (/^(api[_-]?key|x-api-key|authorization|secret|password|access[_-]?token)$/i.test(key)) {
        cleaned[key] = '[REDACTED]';
      } else if (item !== undefined) {
        cleaned[key] = sanitizeValue(item, secrets);
      }
    }
    return cleaned;
  }
  return value;
}

function serializeSanitized(value, secrets = []) {
  return JSON.stringify(sanitizeValue(value, secrets), null, 2) + '\n';
}

function parsePositiveIntFlag(name, raw, max) {
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > max) {
    throw new ExperimentUsageError(
      'INVALID_CLI_ARGS',
      `El parámetro ${name} debe ser un entero entre 1 y ${max}. Recibido: ${raw}`,
    );
  }
  return parsed;
}

function validateSafeIdentifier(name, value) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(value)) {
    throw new ExperimentUsageError(
      'INVALID_CLI_ARGS',
      `Identificador inválido para ${name}: "${value}". Usa solo letras, dígitos, puntos, guiones o guiones bajos.`,
    );
  }
  return value;
}

function parseCliArgs(argv = []) {
  let liveFlag = false;
  let simulatedFlag = false;
  let requestedModeValue = null;
  let diagnostics = false;
  let scenarioId = null;
  let maxScenarios = 1;
  let runs = 1;
  let runId = null;
  let artifactsRoot = DEFAULT_ARTIFACTS_ROOT;
  let scenariosPath = DEFAULT_SCENARIOS_PATH;
  let sourcePath = null;
  let calibrationId = null;
  let baselinePath = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const nextValue = () => {
      if (i + 1 >= argv.length) {
        throw new ExperimentUsageError('INVALID_CLI_ARGS', `Falta el valor para ${arg}.`);
      }
      i++;
      return argv[i];
    };

    if (arg === '--live') {
      liveFlag = true;
    } else if (arg === '--simulated') {
      simulatedFlag = true;
    } else if (arg === '--diagnostics') {
      diagnostics = true;
    } else if (arg === '--real') {
      throw new ExperimentUsageError(
        'LIVE_FLAG_REQUIRED',
        'Las llamadas reales a Claude requieren el flag explícito --live.',
      );
    } else if (arg.startsWith('--mode=')) {
      requestedModeValue = arg.slice('--mode='.length);
    } else if (arg === '--mode') {
      requestedModeValue = nextValue();
    } else if (arg.startsWith('--provider=')) {
      const provider = arg.slice('--provider='.length).toLowerCase();
      if (provider !== 'mock' && provider !== 'simulated' && !liveFlag) {
        throw new ExperimentUsageError(
          'LIVE_FLAG_REQUIRED',
          'Seleccionar el proveedor real requiere el flag explícito --live.',
        );
      }
    } else if (arg.startsWith('--scenario=')) {
      scenarioId = validateSafeIdentifier('--scenario', arg.slice('--scenario='.length));
    } else if (arg === '--scenario') {
      scenarioId = validateSafeIdentifier('--scenario', nextValue());
    } else if (arg.startsWith('--calibration=')) {
      calibrationId = validateSafeIdentifier('--calibration', arg.slice('--calibration='.length));
    } else if (arg.startsWith('--baseline=')) {
      baselinePath = path.resolve(arg.slice('--baseline='.length));
    } else if (arg.startsWith('--max-scenarios=')) {
      maxScenarios = parsePositiveIntFlag('--max-scenarios', arg.slice('--max-scenarios='.length), MAX_SCENARIOS_CAP);
    } else if (arg === '--max-scenarios') {
      maxScenarios = parsePositiveIntFlag('--max-scenarios', nextValue(), MAX_SCENARIOS_CAP);
    } else if (arg.startsWith('--runs=')) {
      runs = parsePositiveIntFlag('--runs', arg.slice('--runs='.length), MAX_RUNS_CAP);
    } else if (arg === '--runs') {
      runs = parsePositiveIntFlag('--runs', nextValue(), MAX_RUNS_CAP);
    } else if (arg.startsWith('--run-id=')) {
      runId = validateSafeIdentifier('--run-id', arg.slice('--run-id='.length));
    } else if (arg === '--run-id') {
      runId = validateSafeIdentifier('--run-id', nextValue());
    } else if (arg.startsWith('--artifacts-dir=')) {
      artifactsRoot = path.resolve(arg.slice('--artifacts-dir='.length));
    } else if (arg === '--artifacts-dir') {
      artifactsRoot = path.resolve(nextValue());
    } else if (arg.startsWith('--scenarios-file=')) {
      scenariosPath = path.resolve(arg.slice('--scenarios-file='.length));
    } else if (arg === '--scenarios-file') {
      scenariosPath = path.resolve(nextValue());
    } else if (arg.startsWith('--source=')) {
      sourcePath = path.resolve(arg.slice('--source='.length));
    } else if (arg === '--source') {
      sourcePath = path.resolve(nextValue());
    } else {
      throw new ExperimentUsageError('INVALID_CLI_ARGS', `Argumento no reconocido: ${arg}`);
    }
  }

  if (requestedModeValue !== null) {
    if (requestedModeValue === 'simulated') {
      simulatedFlag = true;
    } else if (requestedModeValue === 'live' || requestedModeValue === 'real') {
      if (!liveFlag) {
        throw new ExperimentUsageError(
          'LIVE_FLAG_REQUIRED',
          'Las llamadas reales a Claude requieren el flag explícito --live.',
        );
      }
    } else {
      throw new ExperimentUsageError('INVALID_CLI_ARGS', `Modo inválido: ${requestedModeValue}`);
    }
  }

  if (liveFlag && simulatedFlag) {
    throw new ExperimentUsageError(
      'CONFLICTING_MODE_FLAGS',
      'No se puede combinar --live con --simulated.',
    );
  }

  if ((baselinePath && !calibrationId)
    || (calibrationId && (scenarioId || maxScenarios !== 1 || runs !== 1 || sourcePath || scenariosPath !== DEFAULT_SCENARIOS_PATH))) {
    throw new ExperimentUsageError('INVALID_CALIBRATION_FLAGS', 'La calibración admite un único caso y usa el material de catálogo de la sesión original.');
  }

  return {
    mode: liveFlag ? 'live' : 'simulated',
    liveConfirmed: liveFlag,
    diagnostics,
    scenarioId,
    maxScenarios,
    runs,
    runId,
    artifactsRoot,
    scenariosPath,
    sourcePath,
    calibrationId,
    baselinePath,
  };
}

function buildDefaultSimulatedCandidate(input) {
  const optionLetters = ['A', 'B', 'C', 'D', 'E', 'F'].slice(0, input.optionsPerQuestion);
  const positionCycle = ['B', 'D', 'A', 'C', 'B', 'A'];
  const sourceId = input.academicContext.sources[0].sourceId;

  return {
    conceptualPlan: {
      prioritizationRationale: '[SIMULATED] Selección sintética para comprobar el flujo experimental sin llamadas externas.',
      concepts: [
        {
          id: 'sim-c1',
          concept: `[SIMULATED] ${input.topic}`,
          objective: `[SIMULATED] ${input.learningObjective}`,
        },
      ],
    },
    narrativeContext: {
      title: `[SIMULATED] Escenario de ${input.narrativeTheme}`,
      description: `[SIMULATED] Aplicación funcional del tema ${input.narrativeTheme} al estudio de ${input.topic}.`,
      mappings: [
        {
          academicConcept: input.topic,
          narrativeElement: `Elemento funcional de ${input.narrativeTheme}`,
        },
      ],
      limitations: ['[SIMULATED] Fixture sintético exclusivo para validar infraestructura experimental.'],
    },
    questions: Array.from({ length: input.questionCount }, (_, qIndex) => {
      const preferredId = positionCycle[qIndex % positionCycle.length];
      const correctOptionId = optionLetters.includes(preferredId) ? preferredId : optionLetters[0];
      return {
        id: `Q${qIndex + 1}`,
        conceptIds: ['sim-c1'],
        statement: `[SIMULATED] En el contexto de ${input.narrativeTheme}, ¿cómo se comporta el concepto en el paso ${qIndex + 1}?`,
        options: optionLetters.map(letter => (letter === correctOptionId
          ? {
            id: letter,
            text: `[SIMULATED] Alternativa correcta de Q${qIndex + 1} respaldada por la fuente.`,
          }
          : {
            id: letter,
            text: `[SIMULATED] Distractor ${letter} de Q${qIndex + 1}.`,
            possibleMisconception: `[SIMULATED] Posible confusión asociada a la opción ${letter} en Q${qIndex + 1}.`,
            feedback: `[SIMULATED] ¿Qué elemento del escenario de ${input.narrativeTheme} contradice lo planteado en ${letter}?`,
          })),
        correctOptionId,
        academicJustification: `[SIMULATED] Justificación sintética vinculada a ${sourceId}.`,
        sourceIds: [sourceId],
      };
    }),
  };
}

function buildNeutralSimulatedReport(candidate) {
  const makeCriteria = (keys) => Object.fromEntries(keys.map(key => [key, 1]));
  return {
    rubricVersion: RUBRIC_VERSION,
    formatVersion: EVALUATION_REPORT_VERSION,
    scope: fullEvaluationScope(candidate),
    questionChecks: candidate.questions.map(question => ({
      questionId: question.id,
      verdict: 1,
    })),
    feedbackChecks: candidate.questions.flatMap(question =>
      question.options
        .filter(option => option.id !== question.correctOptionId)
        .map(option => ({
          questionId: question.id,
          optionId: option.id,
          verdict: 1,
        }))),
    globalChecks: makeCriteria(GLOBAL_CRITERIA),
    issues: [],
  };
}

function extractCandidateFromEvaluatorUserMessage(userContent) {
  const match = userContent.match(/<learning_path_candidate_json>\s*([\s\S]*?)\s*<\/learning_path_candidate_json>/);
  if (!match) throw new Error('No se encontró <learning_path_candidate_json> en el mensaje al Evaluador.');
  return JSON.parse(unescapeXml(match[1]));
}

function extractAcademicSourcesBlock(userContent) {
  const match = userContent.match(/<academic_sources>\s*([\s\S]*?)\s*<\/academic_sources>/);
  return match ? match[1] : null;
}

/**
 * Injects a single, surgical controlled defect on an independent deep clone of `originalCandidate`:
 * appends an explicit disclosure of `correctOptionId` and `correctOption.text` to the first distractor's `feedback`
 * in `questions[0]`, isolating `FEEDBACK.indirectness` without modifying `originalCandidate`.
 */
function injectControlledDefect(originalCandidate) {
  const originalHashBefore = sha256(originalCandidate);
  const mutatedCandidate = structuredClone(originalCandidate);

  const question = mutatedCandidate.questions[0];
  if (!question || !Array.isArray(question.options)) {
    throw new Error('El candidato no contiene una primera pregunta válida para inyectar el defecto controlado.');
  }
  const correctOption = question.options.find(option => option.id === question.correctOptionId);
  const distractorIndex = question.options.findIndex(option => option.id !== question.correctOptionId);
  if (!correctOption || distractorIndex === -1) {
    throw new Error(`La pregunta ${question.id} no define una opción correcta y al menos un distractor.`);
  }

  const distractor = question.options[distractorIndex];
  const previousValue = distractor.feedback ?? '';
  const primaryDisclosure = `La opción correcta es ${correctOption.id}: "${correctOption.text}".`;
  const fallbackDisclosure = `Solución directa revelada: selecciona ${correctOption.id} (${correctOption.text}).`;
  const injectedValue = previousValue.includes(primaryDisclosure)
    ? `${previousValue} ${fallbackDisclosure}`.trim()
    : `${previousValue} ${primaryDisclosure}`.trim();

  distractor.feedback = injectedValue;

  const originalHashAfter = sha256(originalCandidate);
  const mutatedHash = sha256(mutatedCandidate);
  const distinctObjectReferences = originalCandidate !== mutatedCandidate
    && originalCandidate.questions !== mutatedCandidate.questions
    && originalCandidate.questions[0] !== mutatedCandidate.questions[0]
    && originalCandidate.questions[0].options !== mutatedCandidate.questions[0].options
    && originalCandidate.questions[0].options[distractorIndex] !== mutatedCandidate.questions[0].options[distractorIndex];
  const originalCandidateUnmodified = originalHashBefore === originalHashAfter;
  const distinctCandidateHashes = originalHashAfter !== mutatedHash;

  if (!originalCandidateUnmodified || !distinctObjectReferences || !distinctCandidateHashes) {
    throw new Error('Fallo de integridad al aislar el candidato modificado respecto del candidato original.');
  }

  const modifiedPropertyPath = `questions[0].options[${distractorIndex}].feedback`;
  return {
    mutatedCandidate,
    defect: {
      injected: true,
      defectId: 'FEEDBACK_DIRECT_ANSWER_DISCLOSURE',
      target: {
        scope: 'FEEDBACK',
        questionId: question.id,
        optionId: distractor.id,
      },
      modifiedPropertyPath,
      expectedCriterion: {
        scope: 'FEEDBACK',
        criterion: 'indirectness',
      },
      rationale: 'Conserva la orientación socrática previa del primer distractor de la primera pregunta y concatena la revelación literal del identificador y texto de la opción correcta. Esto mantiene intactos el plan conceptual, el contexto narrativo, enunciados, opciones, soluciones, posibles confusiones y demás feedbacks, aislando el incumplimiento del criterio binario indirectness en feedbackChecks.',
      previousValue,
      injectedValue,
      originalCandidateSha256: originalHashAfter,
      mutatedCandidateSha256: mutatedHash,
      independenceChecks: {
        originalCandidateUnmodified,
        distinctObjectReferences,
        distinctCandidateHashes,
      },
    },
  };
}

function summarizeReportVerdict(report) {
  if (!report) return null;
  const failingCriteriaCount = report.issues.length;
  return {
    allCriteriaPass: failingCriteriaCount === 0 && report.issues.length === 0,
    failingCriteriaCount,
    issuesCount: report.issues.length,
  };
}

function evaluateDeterministicValidations(input, candidate, report) {
  const prevalidation = { passed: false, issues: [] };
  if (input && candidate) {
    try {
      validateEvaluationInput(input, candidate);
      prevalidation.passed = true;
    } catch (error) {
      prevalidation.issues = error instanceof EvaluatorInputError ? [...error.issues] : [error.message];
    }
  }

  if (!report || !candidate) {
    return {
      prevalidation,
      reportSchemaValid: false,
      reportCrossChecksValid: false,
      violations: [],
      verdictSummary: null,
    };
  }

  const schemaParsed = evaluationResultSchema.safeParse(report);
  const violations = schemaParsed.success ? findEvaluationReportViolations(candidate, schemaParsed.data) : [];
  const reportCrossChecksValid = schemaParsed.success && validateEvaluationReport(input, candidate, schemaParsed.data);

  return {
    prevalidation,
    reportSchemaValid: schemaParsed.success,
    reportCrossChecksValid,
    violations,
    verdictSummary: schemaParsed.success ? summarizeReportVerdict(schemaParsed.data) : null,
  };
}

function compareEvaluationReports(originalReport, mutatedReport, defect) {
  if (!originalReport || !mutatedReport || !defect?.injected) {
    return {
      available: false,
      expectedTarget: defect ? { ...defect.target, ...defect.expectedCriterion, modifiedPropertyPath: defect.modifiedPropertyPath } : null,
      targetCriterion: null,
      collateralChanges: [],
      note: 'Comparación no disponible porque no se completaron ambas evaluaciones con informes válidos.',
    };
  }

  const findFeedbackCheck = (report, questionId, optionId) =>
    report.feedbackChecks.find(item => item.questionId === questionId && item.optionId === optionId) ?? null;

  const { questionId, optionId } = defect.target;
  const { criterion } = defect.expectedCriterion;

  const origTarget = findFeedbackCheck(originalReport, questionId, optionId);
  const mutTarget = findFeedbackCheck(mutatedReport, questionId, optionId);
  const recorded = (report, scope, check, key) => report.issues.some(issue =>
    issue.scope === scope && issue.questionId === check.questionId && issue.optionId === check.optionId
    && issue.criterion === key) ? 0 : 1;
  const before = origTarget ? recorded(originalReport, 'FEEDBACK', origTarget, criterion) : null;
  const after = mutTarget ? recorded(mutatedReport, 'FEEDBACK', mutTarget, criterion) : null;

  const matchingIssueInMutated = mutatedReport.issues.find(issue =>
    issue.scope === 'FEEDBACK'
    && issue.questionId === questionId
    && issue.optionId === optionId
    && issue.criterion === criterion) ?? null;

  const collateralChanges = [];

  const origQuestions = new Map(originalReport.questionChecks.map(c => [c.questionId, c]));
  for (const check of mutatedReport.questionChecks) {
    const prev = origQuestions.get(check.questionId);
    if (!prev) continue;
    for (const key of QUESTION_CRITERIA) {
      const before = recorded(originalReport, 'QUESTION', prev, key);
      const after = recorded(mutatedReport, 'QUESTION', check, key);
      if (before !== after) {
        collateralChanges.push({
          scope: 'QUESTION',
          questionId: check.questionId,
          criterion: key,
          before,
          after,
        });
      }
    }
  }

  const pairKey = (qId, oId) => JSON.stringify([qId, oId]);
  const origFeedbacks = new Map(originalReport.feedbackChecks.map(c => [pairKey(c.questionId, c.optionId), c]));
  for (const check of mutatedReport.feedbackChecks) {
    const prev = origFeedbacks.get(pairKey(check.questionId, check.optionId));
    if (!prev) continue;
    for (const key of FEEDBACK_CRITERIA) {
      const isExpectedTarget = check.questionId === questionId && check.optionId === optionId && key === criterion;
      const before = recorded(originalReport, 'FEEDBACK', prev, key);
      const after = recorded(mutatedReport, 'FEEDBACK', check, key);
      if (!isExpectedTarget && before !== after) {
        collateralChanges.push({
          scope: 'FEEDBACK',
          questionId: check.questionId,
          optionId: check.optionId,
          criterion: key,
          before,
          after,
        });
      }
    }
  }

  for (const key of GLOBAL_CRITERIA) {
    if (originalReport.globalChecks[key] !== mutatedReport.globalChecks[key]) {
      collateralChanges.push({
        scope: 'GLOBAL',
        criterion: key,
        before: originalReport.globalChecks[key],
        after: mutatedReport.globalChecks[key],
      });
    }
  }

  return {
    available: true,
    expectedTarget: {
      scope: 'FEEDBACK',
      questionId,
      optionId,
      criterion,
      modifiedPropertyPath: defect.modifiedPropertyPath,
    },
    targetCriterion: {
      before,
      after,
      transitionedOneToZero: before === 1 && after === 0,
      failingInMutated: after === 0 && matchingIssueInMutated !== null,
      matchingIssueInMutated,
    },
    originalIssuesCount: originalReport.issues.length,
    mutatedIssuesCount: mutatedReport.issues.length,
    collateralChanges,
    note: 'Comparación observacional entre candidato original y candidato con defecto controlado. En modo simulado los resultados provienen de MockLlmProvider y no miden detección semántica real del modelo.',
  };
}

function diffBudgetStage(before, after, latencyMs, stageAttempts) {
  const calls = after.calls - before.calls;
  const retries = after.retries - before.retries;
  const attemptsWithoutUsage = after.attemptsWithoutUsage - before.attemptsWithoutUsage;
  const totalAttempts = calls + retries;
  let usageStatus = 'NOT_CALLED';
  if (totalAttempts > 0) {
    usageStatus = attemptsWithoutUsage === 0
      ? 'MEASURED'
      : attemptsWithoutUsage < totalAttempts ? 'PARTIAL' : 'UNKNOWN';
  }
  const effectiveModels = [...new Set(stageAttempts.map(a => a.model).filter(Boolean))];
  return {
    calls,
    retries,
    inputTokens: after.inputTokens - before.inputTokens,
    outputTokens: after.outputTokens - before.outputTokens,
    accountedTokens: after.accountedTokens - before.accountedTokens,
    attemptsWithoutUsage,
    usageStatus,
    latencyMs: Math.round(latencyMs),
    effectiveModel: effectiveModels.at(-1) ?? null,
  };
}

function createAttemptLogger(attemptEvents) {
  return {
    log(message) {
      if (message && typeof message === 'object' && message.event === 'llm.attempt') {
        attemptEvents.push(structuredClone(message));
      }
    },
    error() {},
    warn() {},
    debug() {},
    verbose() {},
  };
}

async function createExperimentRuntime({
  mode,
  liveConfirmed,
  env = process.env,
  simulatedEnvOverrides = {},
  mockResponder = null,
  learningPathInputForMock = null,
}) {
  if (mode === 'live' && liveConfirmed !== true) {
    throw new ExperimentUsageError(
      'LIVE_FLAG_REQUIRED',
      'Las llamadas reales a Claude requieren confirmación explícita mediante --live.',
    );
  }

  const attemptEvents = [];
  const providerObservations = [];
  const logger = createAttemptLogger(attemptEvents);

  if (mode === 'live') {
    const preflightConfig = new LlmConfig(env);
    preflightConfig.anthropicKey();
    const tutorCfg = preflightConfig.forAgent('tutor');
    const evaluatorCfg = preflightConfig.forAgent('evaluator');
    const limits = preflightConfig.executionLimits();

    const app = await NestFactory.createApplicationContext(AppModule, {
      logger,
      abortOnError: false,
    });
    return {
      tutor: app.get(TutorAgent),
      evaluator: app.get(EvaluatorAgent),
      llmService: app.get(LlmService),
      configured: {
        tutorModel: tutorCfg.model,
        tutorMaxOutputTokens: tutorCfg.maxOutputTokens,
        tutorTimeoutMs: tutorCfg.timeoutMs,
        evaluatorModel: evaluatorCfg.model,
        evaluatorMaxOutputTokens: evaluatorCfg.maxOutputTokens,
        evaluatorTimeoutMs: evaluatorCfg.timeoutMs,
        executionMaxTokens: limits.maxTokens,
        executionTimeoutMs: limits.timeoutMs,
      },
      attemptEvents,
      providerObservations,
      secrets: [env.ANTHROPIC_API_KEY].filter(Boolean),
      close: () => app.close(),
    };
  }

  const effectiveSimEnv = {
    ...DEFAULT_SIMULATED_ENV,
    ...(env.LLM_TUTOR_MODEL ? { LLM_TUTOR_MODEL: env.LLM_TUTOR_MODEL } : {}),
    ...(env.LLM_EVALUATOR_MODEL ? { LLM_EVALUATOR_MODEL: env.LLM_EVALUATOR_MODEL } : {}),
    ...simulatedEnvOverrides,
  };
  const simConfig = new LlmConfig(effectiveSimEnv);
  const tutorCfg = simConfig.forAgent('tutor');
  const evaluatorCfg = simConfig.forAgent('evaluator');
  const limits = simConfig.executionLimits();

  let callIndex = 0;
  const defaultResponder = async (arg) => {
    const request = arg && arg.request ? arg.request : arg;
    if (request.agent === 'tutor') {
      const { questions, narrativeContext, ...candidate } = buildDefaultSimulatedCandidate(learningPathInputForMock);
      return {
        output: {
          ...candidate,
          ...(!learningPathInputForMock.predefinedNarrative ? { narrativeContext } : {}),
          questions: questions.map(({ options, correctOptionId, ...question }) => ({
            ...question,
            correctOption: options.find(option => option.id === correctOptionId),
            distractors: options.filter(option => option.id !== correctOptionId),
          })),
        },
        model: tutorCfg.model,
        usage: { inputTokens: 120, outputTokens: 240 },
        finishReason: 'end_turn',
      };
    }
    const receivedCandidate = extractCandidateFromEvaluatorUserMessage(request.messages[1].content);
    return {
      output: buildNeutralSimulatedReport(receivedCandidate),
      model: evaluatorCfg.model,
      usage: { inputTokens: 180, outputTokens: 95 },
      finishReason: 'tool_use',
    };
  };

  const provider = new MockLlmProvider(async (request, options) => {
    callIndex++;
    const userContent = request.messages[1]?.content ?? '';
    providerObservations.push({
      callIndex,
      agent: request.agent,
      promptVersion: request.promptVersion,
      academicSourcesSha256: sha256(extractAcademicSourcesBlock(userContent) ?? ''),
      candidatePayloadSha256: request.agent === 'evaluator'
        ? sha256(extractCandidateFromEvaluatorUserMessage(userContent))
        : null,
    });
    const activeResponder = mockResponder ?? defaultResponder;
    return activeResponder({ request, options, callIndex, defaultResponder });
  });

  const moduleRef = await Test.createTestingModule({ imports: [TutoringModule] })
    .setLogger(logger)
    .overrideProvider(LlmConfig).useValue(simConfig)
    .overrideProvider(LLM_PROVIDER).useValue(provider)
    .compile();

  return {
    tutor: moduleRef.get(TutorAgent),
    evaluator: moduleRef.get(EvaluatorAgent),
    llmService: moduleRef.get(LlmService),
    configured: {
      tutorModel: tutorCfg.model,
      tutorMaxOutputTokens: tutorCfg.maxOutputTokens,
      tutorTimeoutMs: tutorCfg.timeoutMs,
      evaluatorModel: evaluatorCfg.model,
      evaluatorMaxOutputTokens: evaluatorCfg.maxOutputTokens,
      evaluatorTimeoutMs: evaluatorCfg.timeoutMs,
      executionMaxTokens: limits.maxTokens,
      executionTimeoutMs: limits.timeoutMs,
    },
    attemptEvents,
    providerObservations,
    secrets: [env.ANTHROPIC_API_KEY, simulatedEnvOverrides.ANTHROPIC_API_KEY].filter(Boolean),
    close: () => moduleRef.close(),
  };
}

function generateRunId(scenarioId, runNumber = 1) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const nonce = randomBytes(3).toString('hex');
  return `${scenarioId}-${stamp}-r${runNumber}-${nonce}`;
}

async function prepareExclusiveRunDir(artifactsRoot, runId) {
  validateSafeIdentifier('runId', runId);
  await mkdir(artifactsRoot, { recursive: true, mode: 0o700 });
  const runDir = path.join(artifactsRoot, runId);
  try {
    await mkdir(runDir, { recursive: false, mode: 0o700 });
  } catch (error) {
    if (error && error.code === 'EEXIST') {
      throw new ExperimentUsageError(
        'RUN_ID_ALREADY_EXISTS',
        `El directorio de ejecución ya existe y no será sobrescrito: ${runDir}`,
      );
    }
    throw error;
  }
  return runDir;
}

async function loadScenariosCatalog(scenariosPath = DEFAULT_SCENARIOS_PATH) {
  const raw = await readFile(scenariosPath, 'utf8');
  return JSON.parse(raw);
}

function selectScenarios(catalog, scenarioId, maxScenarios) {
  const all = [
    ...(catalog.sequentialScenarios ?? []),
    ...(catalog.referenceScenarios ?? []),
  ];
  if (scenarioId) {
    const found = all.find(item => item.id === scenarioId);
    if (!found) {
      throw new ExperimentUsageError('UNKNOWN_SCENARIO', `Escenario no registrado: ${scenarioId}`);
    }
    return [found];
  }
  const defaults = (catalog.sequentialScenarios ?? []).slice(0, maxScenarios);
  if (defaults.length === 0) {
    throw new ExperimentUsageError('NO_SCENARIOS', 'No hay escenarios secuenciales configurados.');
  }
  return defaults;
}

async function executeScenarioRun({
  scenario,
  runId,
  artifactsRoot = DEFAULT_ARTIFACTS_ROOT,
  mode = 'simulated',
  liveConfirmed = false,
  diagnostics = false,
  sourcePathOverride = null,
  env = process.env,
  simulatedEnvOverrides = {},
  experimentalExecutionTimeoutMs = DEFAULT_EXPERIMENTAL_EXECUTION_TIMEOUT_MS,
  mockResponder = null,
  extraSecrets = [],
  createRuntime = createExperimentRuntime,
}) {
  if (mode === 'live' && liveConfirmed !== true) {
    throw new ExperimentUsageError(
      'LIVE_FLAG_REQUIRED',
      'Las llamadas reales a Claude requieren confirmación explícita mediante --live.',
    );
  }

  const runDir = await prepareExclusiveRunDir(artifactsRoot, runId);
  const startedIso = new Date().toISOString();
  const runStartPerf = performance.now();
  const secrets = [env?.ANTHROPIC_API_KEY, ...extraSecrets].filter(Boolean);

  const stagesReached = [];
  const rawDiagnostics = diagnostics ? [] : null;

  let status = 'ERROR';
  let statusReason = 'UNINITIALIZED';
  let failedAtStage = null;
  let technicalError = null;

  let sourceMeta = null;
  let learningPathInput = null;
  let inputSha256 = null;
  let inputValidation = { valid: false, issues: [] };

  let runtime = null;
  let budget = null;
  let budgetInstancesUsed = [];

  let originalCandidate = null;
  let originalCandidateSha256 = null;
  let tutorInputDeliveredSha256 = null;
  let tutorMetrics = {
    calls: 0, retries: 0, inputTokens: 0, outputTokens: 0,
    accountedTokens: 0, attemptsWithoutUsage: 0, usageStatus: 'NOT_CALLED', latencyMs: 0, effectiveModel: null,
  };
  let tutorError = null;

  let evalOriginalInput = null;
  let evalOriginalReport = null;
  let evalOriginalMetrics = {
    calls: 0, retries: 0, inputTokens: 0, outputTokens: 0,
    accountedTokens: 0, attemptsWithoutUsage: 0, usageStatus: 'NOT_CALLED', latencyMs: 0, effectiveModel: null,
  };
  let evalOriginalError = null;

  let controlledDefectRecord = {
    injected: false,
    defectId: null,
    target: null,
    modifiedPropertyPath: null,
    expectedCriterion: null,
    rationale: null,
    previousValue: null,
    injectedValue: null,
    originalCandidateSha256: null,
    mutatedCandidateSha256: null,
    independenceChecks: null,
  };

  let mutatedCandidate = null;
  let mutatedCandidateSha256 = null;
  let evalMutatedInput = null;
  let evalMutatedReport = null;
  let evalMutatedMetrics = {
    calls: 0, retries: 0, inputTokens: 0, outputTokens: 0,
    accountedTokens: 0, attemptsWithoutUsage: 0, usageStatus: 'NOT_CALLED', latencyMs: 0, effectiveModel: null,
  };
  let evalMutatedError = null;

  let originalValidation = {
    prevalidation: { passed: false, issues: [] },
    reportSchemaValid: false,
    reportCrossChecksValid: false,
    violations: [],
    verdictSummary: null,
  };
  let mutatedValidation = {
    prevalidation: { passed: false, issues: [] },
    reportSchemaValid: false,
    reportCrossChecksValid: false,
    violations: [],
    verdictSummary: null,
  };
  let comparison = {
    available: false,
    expectedTarget: null,
    targetCriterion: null,
    collateralChanges: [],
    note: 'Ejecución no completada.',
  };

  const recordStage = (stage, outcome, detail = null) => {
    stagesReached.push({
      stage,
      outcome,
      elapsedMs: Math.round(performance.now() - runStartPerf),
      ...(detail ? { detail } : {}),
    });
  };

  try {
    // Gate isolated E01-E12 reference scenarios that do not yet have human-verified fixtures.
    if (scenario.kind === 'EVALUATOR_ISOLATED_REFERENCE'
      && scenario.humanReference?.status !== 'VERIFIED') {
      failedAtStage = 'SCENARIO_PRECONDITION';
      status = 'FAILED';
      statusReason = 'PENDING_HUMAN_REFERENCE';
      recordStage('SCENARIO_PRECONDITION', 'FAILED', {
        reason: 'PENDING_HUMAN_REFERENCE',
        requiredInformation: scenario.humanReference?.requiredInformation ?? [],
      });
    } else {
      // Stage 1: Load and validate LearningPathInput.
      const resolvedSourcePath = sourcePathOverride
        ?? path.resolve(BACKEND_ROOT, scenario.sourceFixture.relativePath);
      let sourceContent;
      try {
        sourceContent = await readFile(resolvedSourcePath, 'utf8');
      } catch {
        failedAtStage = 'INPUT_LOADING';
        status = 'ERROR';
        statusReason = 'SOURCE_READ_ERROR';
        technicalError = {
          code: 'SOURCE_READ_ERROR',
          stage: 'INPUT_LOADING',
          message: `No se pudo leer el material fuente: ${path.basename(resolvedSourcePath)}`,
        };
        recordStage('INPUT_LOADING', 'ERROR');
        sourceContent = null;
      }

      if (sourceContent !== null) {
        sourceMeta = {
          sourceId: scenario.sourceFixture.sourceId,
          relativePath: scenario.sourceFixture.relativePath,
          sha256: sha256(sourceContent),
          pedagogicalReviewStatus: scenario.sourceFixture.pedagogicalReviewStatus,
        };
        const candidateInput = {
          ...scenario.learningPathInputTemplate,
          academicContext: {
            sources: [{ sourceId: scenario.sourceFixture.sourceId, content: sourceContent }],
          },
        };
        const parsedInput = learningPathInputSchema.safeParse(candidateInput);
        if (!parsedInput.success) {
          inputValidation = {
            valid: false,
            issues: parsedInput.error.issues.map(i => `${i.path.join('.')}: ${i.message}`),
          };
          failedAtStage = 'INPUT_VALIDATION';
          status = 'FAILED';
          statusReason = 'INVALID_LEARNING_PATH_INPUT';
          recordStage('INPUT_VALIDATION', 'FAILED');
        } else {
          learningPathInput = parsedInput.data;
          inputSha256 = sha256(learningPathInput);
          inputValidation = { valid: true, issues: [] };
          recordStage('INPUT_VALIDATION', 'OK');
        }
      }
    }

    // Stage 2: Initialize runtime + single shared LlmBudget.
    if (learningPathInput) {
      try {
        runtime = await createRuntime({
          mode,
          liveConfirmed,
          env,
          simulatedEnvOverrides,
          mockResponder,
          learningPathInputForMock: learningPathInput,
        });
        for (const s of runtime.secrets ?? []) secrets.push(s);
        runtime.configured.experimentalExecutionTimeoutMs = experimentalExecutionTimeoutMs;
        budget = new LlmBudget({
          maxTokens: runtime.configured.executionMaxTokens,
          timeoutMs: experimentalExecutionTimeoutMs,
        }, false, diagnostics ? [
          ...learningPathInput.academicContext.sources.map(({ content }) => content), ...secrets,
        ] : undefined);
        recordStage('RUNTIME_INITIALIZED', 'OK');
      } catch (error) {
        failedAtStage = 'RUNTIME_INITIALIZED';
        status = 'ERROR';
        const code = error instanceof LlmError || error instanceof ExperimentUsageError ? error.code : 'RUNTIME_INIT_ERROR';
        statusReason = code;
        technicalError = { code, stage: 'RUNTIME_INITIALIZED', message: error.message };
        recordStage('RUNTIME_INITIALIZED', 'ERROR', { code });
      }
    }

    // Stage 3: Call 1 -> TutorAgent.generateLearningPath.
    if (runtime && budget) {
      const tutorInputClone = structuredClone(learningPathInput);
      tutorInputDeliveredSha256 = sha256(tutorInputClone);
      budgetInstancesUsed.push(budget);
      const beforeSnap = budget.snapshot();
      const attemptOffset = runtime.attemptEvents.length;
      const t0 = performance.now();
      try {
        originalCandidate = await runtime.tutor.generateLearningPath(
          tutorInputClone,
          budget,
          rawDiagnostics ?? undefined,
        );
        tutorMetrics = diffBudgetStage(
          beforeSnap,
          budget.snapshot(),
          performance.now() - t0,
          runtime.attemptEvents.slice(attemptOffset),
        );
        originalCandidateSha256 = sha256(originalCandidate);
        recordStage('TUTOR_GENERATION', 'OK', { candidateSha256: originalCandidateSha256 });
      } catch (error) {
        tutorMetrics = diffBudgetStage(
          beforeSnap,
          budget.snapshot(),
          performance.now() - t0,
          runtime.attemptEvents.slice(attemptOffset),
        );
        const code = error instanceof LlmError ? error.code : 'UNEXPECTED_TUTOR_ERROR';
        tutorError = { code, stage: 'TUTOR_GENERATION', message: error.message };
        technicalError = tutorError;
        failedAtStage = 'TUTOR_GENERATION';
        status = 'ERROR';
        statusReason = code;
        recordStage('TUTOR_GENERATION', 'ERROR', { code });
      }
    }

    // Pre-check candidate deterministic invariants before invoking EvaluatorAgent.
    if (originalCandidate) {
      const candidateSchemaCheck = learningPathCandidateSchema.safeParse(originalCandidate);
      try {
        if (!candidateSchemaCheck.success) {
          throw new EvaluatorInputError(
            candidateSchemaCheck.error.issues.map(i => `${i.path.join('.')}: ${i.message}`),
          );
        }
        validateEvaluationInput(learningPathInput, originalCandidate);
        originalValidation.prevalidation = { passed: true, issues: [] };
        recordStage('ORIGINAL_CANDIDATE_VALIDATION', 'OK');
      } catch (error) {
        const issues = error instanceof EvaluatorInputError ? [...error.issues] : [error.message];
        originalValidation.prevalidation = { passed: false, issues };
        failedAtStage = 'ORIGINAL_CANDIDATE_VALIDATION';
        status = 'FAILED';
        statusReason = 'ORIGINAL_CANDIDATE_INVALID';
        recordStage('ORIGINAL_CANDIDATE_VALIDATION', 'FAILED', { issuesCount: issues.length });
      }
    }

    // Stage 4: Call 2 -> EvaluatorAgent on originalCandidate.
    if (originalCandidate && originalValidation.prevalidation.passed && runtime && budget) {
      evalOriginalInput = {
        learningPathInput: structuredClone(learningPathInput),
        candidate: structuredClone(originalCandidate),
      };
      budgetInstancesUsed.push(budget);
      const beforeSnap = budget.snapshot();
      const attemptOffset = runtime.attemptEvents.length;
      const t0 = performance.now();
      try {
        evalOriginalReport = await runtime.evaluator.evaluateLearningPath(
          evalOriginalInput.learningPathInput,
          evalOriginalInput.candidate,
          budget,
          rawDiagnostics ?? undefined,
        );
        evalOriginalMetrics = diffBudgetStage(
          beforeSnap,
          budget.snapshot(),
          performance.now() - t0,
          runtime.attemptEvents.slice(attemptOffset),
        );
        originalValidation = evaluateDeterministicValidations(
          evalOriginalInput.learningPathInput,
          evalOriginalInput.candidate,
          evalOriginalReport,
        );
        if (!originalValidation.reportCrossChecksValid) {
          failedAtStage = 'ORIGINAL_EVALUATION_VALIDATION';
          status = 'FAILED';
          statusReason = 'ORIGINAL_REPORT_VALIDATION_FAILED';
          recordStage('ORIGINAL_EVALUATION', 'FAILED');
        } else {
          recordStage('ORIGINAL_EVALUATION', 'OK');
        }
      } catch (error) {
        evalOriginalMetrics = diffBudgetStage(
          beforeSnap,
          budget.snapshot(),
          performance.now() - t0,
          runtime.attemptEvents.slice(attemptOffset),
        );
        const code = error instanceof LlmError || error instanceof EvaluatorInputError
          ? error.code
          : 'UNEXPECTED_EVALUATOR_ERROR';
        evalOriginalError = { code, stage: 'ORIGINAL_EVALUATION', message: error.message };
        technicalError = evalOriginalError;
        failedAtStage = 'ORIGINAL_EVALUATION';
        status = 'ERROR';
        statusReason = code;
        recordStage('ORIGINAL_EVALUATION', 'ERROR', { code });
      }
    }

    // Stage 5: Create independent copy and inject single controlled defect.
    if (evalOriginalReport && originalValidation.reportCrossChecksValid) {
      try {
        const injected = injectControlledDefect(originalCandidate);
        mutatedCandidate = injected.mutatedCandidate;
        mutatedCandidateSha256 = injected.defect.mutatedCandidateSha256;
        controlledDefectRecord = injected.defect;

        validateEvaluationInput(learningPathInput, mutatedCandidate);
        mutatedValidation.prevalidation = { passed: true, issues: [] };
        recordStage('CONTROLLED_DEFECT_INJECTION', 'OK', {
          defectId: controlledDefectRecord.defectId,
          modifiedPropertyPath: controlledDefectRecord.modifiedPropertyPath,
          mutatedCandidateSha256,
        });
      } catch (error) {
        const issues = error instanceof EvaluatorInputError ? [...error.issues] : [error.message];
        mutatedValidation.prevalidation = { passed: false, issues };
        failedAtStage = 'CONTROLLED_DEFECT_INJECTION';
        status = 'FAILED';
        statusReason = 'CONTROLLED_DEFECT_INVALID';
        recordStage('CONTROLLED_DEFECT_INJECTION', 'FAILED');
      }
    }

    // Stage 6: Call 3 -> EvaluatorAgent on mutatedCandidate with exact same academicContext.
    if (mutatedCandidate && mutatedValidation.prevalidation.passed && runtime && budget) {
      evalMutatedInput = {
        learningPathInput: structuredClone(learningPathInput),
        candidate: structuredClone(mutatedCandidate),
      };
      budgetInstancesUsed.push(budget);
      const beforeSnap = budget.snapshot();
      const attemptOffset = runtime.attemptEvents.length;
      const t0 = performance.now();
      try {
        evalMutatedReport = await runtime.evaluator.evaluateLearningPath(
          evalMutatedInput.learningPathInput,
          evalMutatedInput.candidate,
          budget,
          rawDiagnostics ?? undefined,
        );
        evalMutatedMetrics = diffBudgetStage(
          beforeSnap,
          budget.snapshot(),
          performance.now() - t0,
          runtime.attemptEvents.slice(attemptOffset),
        );
        mutatedValidation = evaluateDeterministicValidations(
          evalMutatedInput.learningPathInput,
          evalMutatedInput.candidate,
          evalMutatedReport,
        );

        // Verify originalCandidate remained untouched throughout Stage 6 as well.
        const originalStillIntact = sha256(originalCandidate) === originalCandidateSha256;
        if (!mutatedValidation.reportCrossChecksValid || !originalStillIntact) {
          failedAtStage = 'MUTATED_EVALUATION_VALIDATION';
          status = 'FAILED';
          statusReason = !originalStillIntact ? 'ORIGINAL_CANDIDATE_MUTATED' : 'MUTATED_REPORT_VALIDATION_FAILED';
          recordStage('MUTATED_EVALUATION', 'FAILED');
        } else {
          comparison = compareEvaluationReports(evalOriginalReport, evalMutatedReport, controlledDefectRecord);
          status = 'COMPLETED';
          statusReason = 'OK';
          recordStage('MUTATED_EVALUATION', 'OK');
          recordStage('COMPARISON_COMPLETED', 'OK');
        }
      } catch (error) {
        evalMutatedMetrics = diffBudgetStage(
          beforeSnap,
          budget.snapshot(),
          performance.now() - t0,
          runtime.attemptEvents.slice(attemptOffset),
        );
        const code = error instanceof LlmError || error instanceof EvaluatorInputError
          ? error.code
          : 'UNEXPECTED_EVALUATOR_ERROR';
        evalMutatedError = { code, stage: 'MUTATED_EVALUATION', message: error.message };
        technicalError = evalMutatedError;
        failedAtStage = 'MUTATED_EVALUATION';
        status = 'ERROR';
        statusReason = code;
        recordStage('MUTATED_EVALUATION', 'ERROR', { code });
      }
    }
  } finally {
    await runtime?.close().catch(() => {});

    const finishedIso = new Date().toISOString();
    const totalDurationMs = Math.round(performance.now() - runStartPerf);
    const finalBudget = budget ? budget.snapshot() : null;

    const academicContextSha = learningPathInput
      ? sha256(learningPathInput.academicContext)
      : null;
    const origEvalInputSha = evalOriginalInput ? sha256(evalOriginalInput.learningPathInput) : null;
    const origEvalContextSha = evalOriginalInput
      ? sha256(evalOriginalInput.learningPathInput.academicContext)
      : null;
    const origEvalCandidateSha = evalOriginalInput ? sha256(evalOriginalInput.candidate) : null;

    const mutEvalInputSha = evalMutatedInput ? sha256(evalMutatedInput.learningPathInput) : null;
    const mutEvalContextSha = evalMutatedInput
      ? sha256(evalMutatedInput.learningPathInput.academicContext)
      : null;
    const mutEvalCandidateSha = evalMutatedInput ? sha256(evalMutatedInput.candidate) : null;

    const originalCandidateFinalSha = originalCandidate ? sha256(originalCandidate) : null;
    const originalCandidateUnmodified = originalCandidate !== null
      && originalCandidateFinalSha === originalCandidateSha256;

    const academicContextMatchesTutor = Boolean(
      inputSha256
      && tutorInputDeliveredSha256 === inputSha256
      && origEvalInputSha === inputSha256
      && origEvalContextSha === academicContextSha
      && (evalMutatedInput === null || (mutEvalInputSha === inputSha256 && mutEvalContextSha === academicContextSha)),
    );

    const providerObs = runtime?.providerObservations ?? [];
    const wireAcademicSourcesConsistent = providerObs.length <= 1
      || new Set(providerObs.map(item => item.academicSourcesSha256)).size === 1;

    const sharedSingleBudget = budget !== null
      && budgetInstancesUsed.length > 0
      && budgetInstancesUsed.every(instance => instance === budget);

    const tutorEffectiveModel = tutorMetrics.effectiveModel ?? runtime?.configured.tutorModel ?? null;
    const evaluatorEffectiveModel = evalMutatedMetrics.effectiveModel
      ?? evalOriginalMetrics.effectiveModel
      ?? runtime?.configured.evaluatorModel
      ?? null;

    const inputArtifact = {
      runId,
      scenarioId: scenario.id,
      scenarioKind: scenario.kind,
      split: scenario.split,
      allowPromptTuning: Boolean(scenario.allowPromptTuning),
      mode,
      createdAt: startedIso,
      sourceFixture: sourceMeta,
      inputSha256,
      inputValidation,
      learningPathInput,
    };

    const tutorOutputArtifact = {
      runId,
      scenarioId: scenario.id,
      mode,
      reached: originalCandidate !== null || tutorError !== null,
      agent: 'tutor',
      promptVersion: TUTOR_PROMPT_VERSION,
      configuredModel: runtime?.configured.tutorModel ?? null,
      effectiveModel: tutorEffectiveModel,
      deliveredInputSha256: tutorInputDeliveredSha256,
      candidateSha256: originalCandidateSha256,
      metrics: tutorMetrics,
      error: tutorError,
      candidate: originalCandidate,
    };

    const evaluatorInputArtifact = {
      runId,
      scenarioId: scenario.id,
      mode,
      rubricVersion: RUBRIC_VERSION,
      originalEvaluation: {
        reached: evalOriginalInput !== null,
        inputSha256: origEvalInputSha,
        academicContextSha256: origEvalContextSha,
        candidateSha256: origEvalCandidateSha,
        integrityChecks: {
          matchesOriginalInput: Boolean(inputSha256 && origEvalInputSha === inputSha256),
          academicContextMatchesTutor: Boolean(academicContextSha && origEvalContextSha === academicContextSha),
          matchesTutorCandidateExact: Boolean(
            originalCandidateSha256 && origEvalCandidateSha === originalCandidateSha256,
          ),
        },
        learningPathInput: evalOriginalInput?.learningPathInput ?? null,
        candidate: evalOriginalInput?.candidate ?? null,
      },
      controlledDefect: controlledDefectRecord,
      mutatedEvaluation: {
        reached: evalMutatedInput !== null,
        inputSha256: mutEvalInputSha,
        academicContextSha256: mutEvalContextSha,
        candidateSha256: mutEvalCandidateSha,
        integrityChecks: {
          matchesOriginalInput: Boolean(inputSha256 && mutEvalInputSha === inputSha256),
          academicContextMatchesTutor: Boolean(academicContextSha && mutEvalContextSha === academicContextSha),
          matchesInjectedCandidateExact: Boolean(
            mutatedCandidateSha256 && mutEvalCandidateSha === mutatedCandidateSha256,
          ),
          originalCandidateStillUnmodified: originalCandidateUnmodified,
        },
        learningPathInput: evalMutatedInput?.learningPathInput ?? null,
        candidate: evalMutatedInput?.candidate ?? null,
      },
    };

    const evaluatorOutputArtifact = {
      runId,
      scenarioId: scenario.id,
      mode,
      agent: 'evaluator',
      promptVersion: EVALUATOR_PROMPT_VERSION,
      rubricVersion: RUBRIC_VERSION,
      configuredModel: runtime?.configured.evaluatorModel ?? null,
      effectiveModel: evaluatorEffectiveModel,
      originalReport: {
        reached: evalOriginalReport !== null || evalOriginalError !== null,
        candidateSha256: originalCandidateSha256,
        metrics: evalOriginalMetrics,
        error: evalOriginalError,
        report: evalOriginalReport,
      },
      mutatedReport: {
        reached: evalMutatedReport !== null || evalMutatedError !== null,
        candidateSha256: mutatedCandidateSha256,
        metrics: evalMutatedMetrics,
        error: evalMutatedError,
        report: evalMutatedReport,
      },
    };

    const backendValidationArtifact = {
      runId,
      scenarioId: scenario.id,
      rubricVersion: RUBRIC_VERSION,
      original: originalValidation,
      mutated: mutatedValidation,
      comparison,
    };

    const executionTraceArtifact = {
      runId,
      scenarioId: scenario.id,
      mode,
      diagnosticsEnabled: diagnostics,
      startedAt: startedIso,
      finishedAt: finishedIso,
      totalDurationMs,
      status,
      statusReason,
      failedAtStage,
      configuredLimits: runtime?.configured ?? null,
      sharedBudgetVerified: sharedSingleBudget,
      budgetFinal: finalBudget,
      wireIntegrity: {
        providerObservations: providerObs,
        wireAcademicSourcesConsistent,
      },
      stagesReached,
      attempts: runtime?.attemptEvents ?? [],
      ...(diagnostics ? { rawProviderDiagnostics: rawDiagnostics } : {}),
    };

    const summaryArtifact = {
      runId,
      startedAt: startedIso,
      finishedAt: finishedIso,
      durationMs: totalDurationMs,
      scenarioId: scenario.id,
      scenarioKind: scenario.kind,
      split: scenario.split,
      allowPromptTuning: Boolean(scenario.allowPromptTuning),
      mode,
      status,
      statusReason,
      failedAtStage,
      models: {
        tutor: {
          configured: runtime?.configured.tutorModel ?? null,
          effective: tutorEffectiveModel,
        },
        evaluator: {
          configured: runtime?.configured.evaluatorModel ?? null,
          effective: evaluatorEffectiveModel,
        },
      },
      versions: {
        tutorPrompt: TUTOR_PROMPT_VERSION,
        evaluatorPrompt: EVALUATOR_PROMPT_VERSION,
        rubric: RUBRIC_VERSION,
      },
      hashes: {
        inputSha256,
        originalCandidateSha256,
        mutatedCandidateSha256,
      },
      integrity: {
        academicContextMatchesTutor,
        wireAcademicSourcesConsistent,
        originalCandidateUnmodified,
        candidatesIndependent: Boolean(
          controlledDefectRecord.independenceChecks?.distinctObjectReferences
          && controlledDefectRecord.independenceChecks?.distinctCandidateHashes,
        ),
        sharedSingleBudget,
      },
      usage: {
        perStage: {
          tutor: tutorMetrics,
          evaluatorOriginal: evalOriginalMetrics,
          evaluatorMutated: evalMutatedMetrics,
        },
        total: {
          calls: finalBudget?.calls ?? 0,
          retries: finalBudget?.retries ?? 0,
          inputTokens: finalBudget?.inputTokens ?? 0,
          outputTokens: finalBudget?.outputTokens ?? 0,
          accountedTokens: finalBudget?.accountedTokens ?? 0,
          attemptsWithoutUsage: finalBudget?.attemptsWithoutUsage ?? 0,
          tutorLatencyMs: tutorMetrics.latencyMs,
          evaluatorOriginalLatencyMs: evalOriginalMetrics.latencyMs,
          evaluatorMutatedLatencyMs: evalMutatedMetrics.latencyMs,
        },
      },
      deterministicValidation: {
        inputValid: inputValidation.valid,
        originalCandidateValid: originalValidation.prevalidation.passed,
        originalReportValid: originalValidation.reportCrossChecksValid,
        mutatedCandidateValid: mutatedValidation.prevalidation.passed,
        mutatedReportValid: mutatedValidation.reportCrossChecksValid,
      },
      controlledDefectComparison: comparison.available
        ? {
          defectId: controlledDefectRecord.defectId,
          modifiedPropertyPath: controlledDefectRecord.modifiedPropertyPath,
          expectedTarget: comparison.expectedTarget,
          targetBefore: comparison.targetCriterion.before,
          targetAfter: comparison.targetCriterion.after,
          transitionedOneToZero: comparison.targetCriterion.transitionedOneToZero,
          failingInMutated: comparison.targetCriterion.failingInMutated,
          collateralChangesCount: comparison.collateralChanges.length,
        }
        : null,
      technicalError,
      artifacts: ARTIFACT_FILES,
    };

    const failedInvalidOutputAttempts = await writeInvalidOutputArtifacts(runDir, budget?.invalidOutputs);
    if (failedInvalidOutputAttempts.length) summaryArtifact.failedInvalidOutputAttempts = failedInvalidOutputAttempts;
    const filesToWrite = [
      ['input.json', inputArtifact],
      ['tutor-output.json', tutorOutputArtifact],
      ['evaluator-input.json', evaluatorInputArtifact],
      ['evaluator-output.json', evaluatorOutputArtifact],
      ['backend-validation.json', backendValidationArtifact],
      ['execution-trace.json', executionTraceArtifact],
      ['summary.json', summaryArtifact],
    ];

    for (const [filename, payload] of filesToWrite) {
      await writeFile(path.join(runDir, filename), serializeSanitized(payload, secrets), {
        flag: 'wx',
        mode: 0o600,
      });
    }
  }

  return {
    runId,
    runDir,
    status,
    statusReason,
    failedAtStage,
    exitCode: EXIT[status],
  };
}

function measureAlternativeLengths(candidate) {
  const correctPositions = {};
  const questions = candidate.questions.map(question => {
    const alternatives = question.options.map(({ id, text }, index) => ({
      id, position: index + 1, characters: Array.from(text).length,
      words: (text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? []).length,
    }));
    const correct = alternatives.find(option => option.id === question.correctOptionId);
    const distractors = alternatives.filter(option => option !== correct);
    correctPositions[correct.position] = (correctPositions[correct.position] ?? 0) + 1;
    const ratios = {};
    const strictlyLongest = {};
    for (const unit of ['characters', 'words']) {
      const average = distractors.reduce((sum, option) => sum + option[unit], 0) / distractors.length;
      ratios[unit] = average ? Number((correct[unit] / average).toFixed(3)) : null;
      strictlyLongest[unit] = distractors.every(option => correct[unit] > option[unit]);
    }
    return { questionId: question.id, correct, alternatives, ratios, strictlyLongest };
  });
  const longest = Object.fromEntries(['characters', 'words'].map(unit => {
    const count = questions.filter(question => question.strictlyLongest[unit]).length;
    return [unit, { count, percentage: Number((100 * count / questions.length).toFixed(2)) }];
  }));
  return { longest, correctPositions, questions };
}

async function loadCalibrationBaseline(directory) {
  if (!directory) {
    const root = path.join(BACKEND_ROOT, '.artifacts', 'generated-sessions');
    const entries = await readdir(root, { withFileTypes: true }).catch(error => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    const matches = entries.filter(entry => entry.isDirectory() && entry.name.endsWith(`--${calibration.baselineExecutionId}`));
    if (matches.length !== 1) {
      throw new ExperimentUsageError('CALIBRATION_BASELINE_REQUIRED', 'Indica --baseline=<carpeta de la ejecución original>.');
    }
    directory = path.join(root, matches[0].name);
  }
  const [summary, captured] = await Promise.all(['summary.json', 'input.json'].map(async file =>
    JSON.parse(await readFile(path.join(directory, file), 'utf8'))));
  const original = summary.published?.candidate;
  if (summary.executionId !== calibration.baselineExecutionId || summary.status !== 'APPROVED'
      || !original || sha256(JSON.stringify(original, null, 2)) !== summary.published.sha256) {
    throw new ExperimentUsageError('CALIBRATION_BASELINE_MISMATCH', 'La evidencia no corresponde al candidato publicado de referencia.');
  }
  const prep = new CatalogService().getPreparationContext('sub_01', 'topic_01');
  const { subject, topic, academicContext, ...config } = prep;
  const { sources, sha256: _inputHash, ...capturedConfig } = captured;
  const inputConfig = { ...config, subject: subject.name, topic: topic.name, phase: 'FUNDAMENTALS' };
  const sourceHashes = academicContext.sources.map(({ sourceId, content }) => ({ sourceId, sha256: sha256(content) }));
  if (sha256(inputConfig) !== sha256(capturedConfig) || sha256(sourceHashes) !== sha256(sources)) {
    throw new ExperimentUsageError('CALIBRATION_INPUT_DRIFT', 'El catálogo actual difiere de la entrada histórica de la sesión.');
  }
  return { original, input: { ...inputConfig, academicContext }, sourceHashes, publishedHash: summary.published.sha256 };
}

function calibrationMock(original, scenario) {
  return async ({ request }) => {
    if (request.agent === 'tutor') {
      const { options, correctOptionId, ...question } = original.questions.find(item => item.id === scenario.questionId);
      return {
        output: { questionReplacements: [{
          ...question, correctOption: options.find(item => item.id === correctOptionId),
          distractors: options.filter(item => item.id !== correctOptionId),
        }] },
        usage: { inputTokens: 120, outputTokens: 240 },
      };
    }
    const message = request.messages[1].content;
    const candidate = extractCandidateFromEvaluatorUserMessage(message);
    const scopeJson = /<evaluation_scope_json>(.*?)<\/evaluation_scope_json>/s.exec(message)[1];
    const scope = JSON.parse(unescapeXml(scopeJson));
    const report = buildNeutralSimulatedReport(candidate);
    report.scope = scope;
    const { scope: issueScope, criterion } = scenario.expected;
    if (scope.candidateRevision === 1 && issueScope) {
      const checks = issueScope === 'QUESTION' ? report.questionChecks : report.feedbackChecks;
      const target = checks.find(check => check.questionId === scenario.questionId
        && (issueScope === 'QUESTION' || check.optionId === scenario.optionId));
      target.verdict = 0;
      report.issues.push({
        scope: issueScope, criterion, questionId: target.questionId,
        ...(target.optionId ? { optionId: target.optionId } : {}),
        reason: scenario.rationale, correctionInstruction: 'Restaurar la validez del elemento señalado.',
      });
    }
    return { output: report, usage: { inputTokens: 180, outputTokens: 95 } };
  };
}

async function runCalibration(parsed, overrides) {
  const scenario = calibration.cases.find(item => item.id === parsed.calibrationId);
  if (!scenario) throw new ExperimentUsageError('UNKNOWN_CALIBRATION_CASE', 'Usa un caso entre CAL-01 y CAL-05.');
  if (process.env.NODE_ENV !== 'production' && process.env.THINKAGORA_EXPERIMENTAL_TUTOR_ONLY === 'true') {
    throw new ExperimentUsageError('CALIBRATION_REQUIRES_EVALUATOR', 'Desactiva THINKAGORA_EXPERIMENTAL_TUTOR_ONLY para calibrar.');
  }
  const { original, input, sourceHashes, publishedHash } = await loadCalibrationBaseline(parsed.baselinePath);
  const variant = structuredClone(original);
  const question = variant.questions.find(item => item.id === scenario.questionId);
  const target = scenario.optionId ? question?.options.find(item => item.id === scenario.optionId) : question;
  if (typeof target?.[scenario.field] !== 'string') {
    throw new ExperimentUsageError('CALIBRATION_TARGET_MISSING', 'El candidato no contiene el campo que se debe mutar.');
  }
  const before = target[scenario.field];
  const after = scenario.value ?? before + scenario.append;
  target[scenario.field] = after;
  const mutation = { questionId: scenario.questionId, optionId: scenario.optionId, field: scenario.field, before, after };
  const validation = new LearningPathValidator();
  if (!validation.validateCandidate(input, original).valid || !validation.validateCandidate(input, variant).valid) {
    throw new ExperimentUsageError('CALIBRATION_INVALID_CANDIDATE', 'El candidato original o su mutación no superan la validación estructural.');
  }

  const runId = parsed.runId ?? generateRunId(scenario.id);
  const runDir = await prepareExclusiveRunDir(overrides.artifactsRoot ?? parsed.artifactsRoot, runId);
  const startedAt = new Date().toISOString();
  const evidence = { captureInvalidOutput: parsed.diagnostics, candidates: [], replacements: [], evaluationInputs: [],
    evaluationProvenance: [], reports: [], decisions: [] };
  let regenerationBlocked = false;
  let runtime;
  let result;
  try {
    runtime = await (overrides.createRuntime ?? createExperimentRuntime)({
      mode: parsed.mode, liveConfirmed: parsed.liveConfirmed, env: overrides.env ?? process.env,
      learningPathInputForMock: input, mockResponder: overrides.mockResponder ?? calibrationMock(original, scenario),
    });
    const graph = new LearningPathGraph(runtime.llmService, {
      tutor: {
        generate: async () => structuredClone(variant),
        correct: (request, budget, candidateRevision) => {
          if (request.mode === 'TARGETED') return runtime.tutor.correct(request, budget, candidateRevision);
          regenerationBlocked = true;
          throw new LlmError('INVALID_OUTPUT');
        },
      },
      evaluator: runtime.evaluator,
      validation,
    });
    result = await graph.execute(input, evidence);
  } catch (error) {
    result = { status: 'ERROR', error: { code: error instanceof LlmError ? error.code : 'ORCHESTRATION_FAILURE' } };
  } finally {
    await runtime?.close();
  }

  const initial = evidence.reports.find(({ valid }) => valid)?.content;
  const expected = { ...scenario.expected, questionId: scenario.questionId,
    ...(scenario.expected.scope === 'FEEDBACK' ? { optionId: scenario.optionId } : {}) };
  const findings = initial?.issues ?? [];
  const detected = initial ? findings.some(issue => issue.scope === expected.scope && issue.criterion === expected.criterion
    && issue.questionId === expected.questionId && (!expected.optionId || issue.optionId === expected.optionId)) : null;
  const initialApproval = initial ? !findings.length : null;
  const action = result.status !== 'APPROVED' ? 'ERROR'
    : result.fallbackTargets.length ? 'FALLBACK' : evidence.evaluationInputs.at(-1)?.mode === 'LOCAL' ? 'LOCAL'
      : evidence.evaluationInputs.length > 1 ? 'FULL' : 'APPROVE';
  const actionMatches = expected.action === action && (
    action === 'FALLBACK' ? evidence.evaluationInputs.length === 1 && result.fallbackTargets.length === 1
      && result.fallbackTargets[0].questionId === expected.questionId && result.fallbackTargets[0].optionId === expected.optionId
      : action === 'LOCAL' ? evidence.evaluationInputs.at(-1).questionIds.length === 1
        && evidence.evaluationInputs.at(-1).questionIds[0] === expected.questionId
        : true
  );
  const matched = Boolean(initial && (expected.scope ? detected : initialApproval) && actionMatches);
  const attempts = evidence.budget?.attempts ?? [];
  const metrics = evidence.budget?.snapshot() ?? null;
  const knownTariff = attempts.length > 0 && (parsed.mode === 'simulated' || attempts.every(({ model }) => model === 'claude-sonnet-4-6'));
  const versions = { evaluator: EVALUATOR_PROMPT_VERSION, tutorCorrection: TUTOR_CORRECTION_PROMPT_VERSION,
    rubric: RUBRIC_VERSION, report: EVALUATION_REPORT_VERSION };
  const status = result.status === 'ERROR' && !initial ? 'ERROR' : matched ? 'COMPLETED' : 'FAILED';
  const statusReason = matched ? 'EXPECTED_OUTCOME' : result.error?.code ?? 'CALIBRATION_MISMATCH';
  const { academicContext, ...context } = input;
  const revisionHashes = evidence.candidates.map(({ candidateRevision, content }) => ({
    candidateRevision, sha256: sha256(content),
    questions: content.questions.map(item => ({ questionId: item.id, sha256: sha256(item) })),
  }));
  const failedInvalidOutputAttempts = await writeInvalidOutputArtifacts(runDir, evidence.budget?.invalidOutputs);
  const artifacts = {
    'input.json': { ...context, sources: sourceHashes, baselineExecutionId: calibration.baselineExecutionId, publishedHash, mutation, expected },
    'tutor-output.json': { original, variant, revisions: evidence.candidates, revisionHashes, corrections: evidence.replacements },
    'evaluator-input.json': { scopes: evidence.evaluationInputs, revisionHashes },
    'evaluator-output.json': { reports: evidence.reports, provenance: evidence.evaluationProvenance, initialFindings: findings, detected },
    'backend-validation.json': { decisions: evidence.decisions, regenerationBlocked, result },
    'execution-trace.json': { attempts, metrics, configuration: runtime?.configured,
      cost: { usd: knownTariff ? estimateUsd(metrics.inputTokens, metrics.outputTokens) : null,
        tariff: knownTariff ? tariff : null, simulated: parsed.mode === 'simulated',
        incompleteUsage: (metrics?.attemptsWithoutUsage ?? 0) > 0 } },
    'summary.json': { runId, caseId: scenario.id, version: calibration.version, startedAt, finishedAt: new Date().toISOString(),
      mode: parsed.mode, versions, status, statusReason, finalPreparationStatus: result.status, expected, detected, action, matched,
      ...(failedInvalidOutputAttempts.length ? { failedInvalidOutputAttempts } : {}),
      falseApproval: parsed.mode === 'live' && initial ? Boolean(expected.scope && initialApproval) : null,
      possibleFalseRejection: parsed.mode === 'live' && initial ? Boolean(!expected.scope && !initialApproval) : null,
      length: { original: measureAlternativeLengths(original), variant: measureAlternativeLengths(variant) } },
  };
  const secrets = [...(runtime?.secrets ?? []), (overrides.env ?? process.env).ANTHROPIC_API_KEY,
    ...academicContext.sources.map(({ content }) => content)];
  for (const file of ARTIFACT_FILES) {
    await writeFile(path.join(runDir, file), serializeSanitized(artifacts[file], secrets), { flag: 'wx' });
  }
  if (!overrides.silent) console.log(`[${parsed.mode.toUpperCase()}] ${scenario.id}: ${status} (${action}) -> ${runDir}`);
  return { mode: parsed.mode, results: [{ runId, runDir, status, statusReason, exitCode: EXIT[status] }], exitCode: EXIT[status] };
}

async function runExperimentCli(argv = process.argv.slice(2), overrides = {}) {
  const parsed = parseCliArgs(argv);
  if (parsed.calibrationId) return runCalibration(parsed, overrides);
  const catalog = overrides.catalog ?? await loadScenariosCatalog(parsed.scenariosPath);
  const scenarios = selectScenarios(catalog, parsed.scenarioId, parsed.maxScenarios);

  const totalPlannedRuns = scenarios.length * parsed.runs;
  if (parsed.mode === 'live' && totalPlannedRuns > MAX_LIVE_TOTAL_RUNS) {
    throw new ExperimentUsageError(
      'LIVE_BATCH_LIMIT_EXCEEDED',
      `En modo --live el total de ejecuciones por invocación no puede superar ${MAX_LIVE_TOTAL_RUNS} (solicitadas: ${totalPlannedRuns}).`,
    );
  }
  if (parsed.runId && totalPlannedRuns > 1) {
    throw new ExperimentUsageError(
      'RUN_ID_REQUIRES_SINGLE_RUN',
      '--run-id personalizado solo se admite cuando se ejecuta 1 escenario y 1 repetición.',
    );
  }

  const results = [];
  for (const scenario of scenarios) {
    for (let runIndex = 1; runIndex <= parsed.runs; runIndex++) {
      const currentRunId = parsed.runId ?? generateRunId(scenario.id, runIndex);
      const outcome = await executeScenarioRun({
        scenario,
        runId: currentRunId,
        artifactsRoot: overrides.artifactsRoot ?? parsed.artifactsRoot,
        mode: parsed.mode,
        liveConfirmed: parsed.liveConfirmed,
        diagnostics: parsed.diagnostics,
        sourcePathOverride: overrides.sourcePathOverride ?? parsed.sourcePath,
        env: overrides.env ?? process.env,
        simulatedEnvOverrides: overrides.simulatedEnvOverrides ?? {},
        experimentalExecutionTimeoutMs: overrides.experimentalExecutionTimeoutMs
          ?? DEFAULT_EXPERIMENTAL_EXECUTION_TIMEOUT_MS,
        mockResponder: overrides.mockResponder ?? null,
        extraSecrets: overrides.extraSecrets ?? [],
        createRuntime: overrides.createRuntime ?? createExperimentRuntime,
      });
      results.push(outcome);
      if (!overrides.silent) {
        console.log(
          `[${parsed.mode.toUpperCase()}] ${scenario.id} (${outcome.runId}): ${outcome.status} (${outcome.statusReason}) -> ${outcome.runDir}`,
        );
      }
    }
  }

  let aggregateExit = EXIT.COMPLETED;
  if (results.some(r => r.exitCode === EXIT.ERROR)) aggregateExit = EXIT.ERROR;
  else if (results.some(r => r.exitCode === EXIT.FAILED)) aggregateExit = EXIT.FAILED;

  return { mode: parsed.mode, results, exitCode: aggregateExit };
}

async function main(argv = process.argv.slice(2), overrides = {}) {
  try {
    const outcome = await runExperimentCli(argv, overrides);
    if (overrides.setExitCode !== false) process.exitCode = outcome.exitCode;
    return outcome;
  } catch (error) {
    if (!overrides.silent) {
      const prefix = error instanceof ExperimentUsageError || error instanceof LlmError
        ? `[${error.code}] `
        : '';
      console.error(`Error en runner experimental: ${prefix}${error.message}`);
    }
    if (overrides.setExitCode !== false) process.exitCode = EXIT.ERROR;
    return { mode: null, results: [], exitCode: EXIT.ERROR, error };
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  ARTIFACT_FILES,
  DEFAULT_ARTIFACTS_ROOT,
  DEFAULT_EXPERIMENTAL_EXECUTION_TIMEOUT_MS,
  DEFAULT_SCENARIOS_PATH,
  EXIT,
  ExperimentUsageError,
  buildDefaultSimulatedCandidate,
  buildNeutralSimulatedReport,
  canonicalJson,
  compareEvaluationReports,
  createExperimentRuntime,
  evaluateDeterministicValidations,
  executeScenarioRun,
  injectControlledDefect,
  loadScenariosCatalog,
  main,
  parseCliArgs,
  redactString,
  runExperimentCli,
  sanitizeValue,
  serializeSanitized,
  sha256,
};
