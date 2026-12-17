require('reflect-metadata');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const runner = require('../scripts/run-evaluator-experiment.cjs');
const { TUTOR_PROMPT_VERSION } = require('../dist/tutoring/agents/tutor/prompts/tutor.prompt.js');

const BACKEND_ROOT = path.resolve(__dirname, '..');
const RUNNER_SCRIPT = path.join(BACKEND_ROOT, 'scripts', 'run-evaluator-experiment.cjs');

function makeTempDir(context) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-exp-'));
  context.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function readArtifacts(runDir) {
  const loaded = {};
  const rawTexts = {};
  for (const file of runner.ARTIFACT_FILES) {
    const fullPath = path.join(runDir, file);
    assert.equal(fs.existsSync(fullPath), true, `Missing artifact ${file}`);
    const raw = fs.readFileSync(fullPath, 'utf8');
    rawTexts[file] = raw;
    loaded[file] = JSON.parse(raw);
  }
  return { loaded, rawTexts };
}

test('CLI runs in simulated mode by default (0 live HTTP calls) even if ANTHROPIC_API_KEY is set in env', (context) => {
  const dir = makeTempDir(context);
  const fakeKey = 'sk-ant-api03-secretKeyShouldNeverBeCalled999999';
  const child = spawnSync(
    process.execPath,
    [RUNNER_SCRIPT, `--artifacts-dir=${dir}`, '--run-id=sim-default-01'],
    {
      cwd: BACKEND_ROOT,
      encoding: 'utf8',
      env: { ...process.env, ANTHROPIC_API_KEY: fakeKey },
    },
  );

  assert.equal(child.status, runner.EXIT.COMPLETED, child.stderr || child.stdout);
  const runDir = path.join(dir, 'sim-default-01');
  const { loaded, rawTexts } = readArtifacts(runDir);

  const summary = loaded['summary.json'];
  assert.equal(summary.mode, 'simulated');
  assert.equal(summary.status, 'COMPLETED');
  assert.equal(summary.usage.total.calls, 3);
  assert.equal(summary.usage.total.retries, 0);
  assert.equal(summary.integrity.sharedSingleBudget, true);
  assert.equal(summary.integrity.academicContextMatchesTutor, true);
  assert.equal(summary.integrity.wireAcademicSourcesConsistent, true);
  assert.equal(summary.integrity.originalCandidateUnmodified, true);
  assert.equal(summary.integrity.candidatesIndependent, true);

  // Neutral simulation does not artificially claim semantic defect detection.
  assert.equal(summary.controlledDefectComparison.targetBefore, 1);
  assert.equal(summary.controlledDefectComparison.targetAfter, 1);
  assert.equal(summary.controlledDefectComparison.transitionedOneToZero, false);

  for (const [file, text] of Object.entries(rawTexts)) {
    assert.equal(text.includes(fakeKey), false, `Secret leaked in ${file}`);
  }
});

test('single-case calibration reuses the published candidate and exercises fallback, local correction and approval', async context => {
  const dir = makeTempDir(context);
  const reference = require('../experiments/fixtures/evaluator-calibration-length.json');
  const { CatalogService } = require('../dist/catalog/catalog.service.js');
  const { subject, topic, academicContext, ...config } = new CatalogService().getPreparationContext('sub_01', 'topic_01');
  const input = { ...config, subject: subject.name, topic: topic.name, phase: 'FUNDAMENTALS' };
  const original = runner.buildDefaultSimulatedCandidate({ ...input, academicContext });
  original.narrativeContext = input.predefinedNarrative;
  original.questions.forEach((question, index) => {
    question.id = `q${index + 1}`;
    const correct = question.options.find(option => option.id === question.correctOptionId);
    const optionA = question.options.find(option => option.id === 'A');
    [correct.id, optionA.id] = [optionA.id, correct.id];
    question.correctOptionId = 'A';
  });
  const baselinePath = path.join(dir, 'baseline');
  fs.mkdirSync(baselinePath);
  const baseline = {
    executionId: reference.baselineExecutionId, status: 'APPROVED',
    published: { candidate: original, sha256: runner.sha256(JSON.stringify(original, null, 2)) },
  };
  fs.writeFileSync(path.join(baselinePath, 'summary.json'), JSON.stringify(baseline));
  fs.writeFileSync(path.join(baselinePath, 'input.json'), JSON.stringify({
    ...input, sources: academicContext.sources.map(({ sourceId, content }) => ({ sourceId, sha256: runner.sha256(content) })),
  }));
  const unexpectedFetch = context.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected network call'); });
  for (const scenario of reference.cases) {
    const run = await runner.runExperimentCli([
      `--calibration=${scenario.id}`, `--baseline=${baselinePath}`, `--artifacts-dir=${dir}`,
    ], { silent: true });
    assert.equal(run.exitCode, runner.EXIT.COMPLETED, scenario.id);
    const { loaded } = readArtifacts(run.results[0].runDir);
    const summary = loaded['summary.json'];
    assert.equal(summary.matched, true);
    assert.equal(summary.action, scenario.expected.action);
    assert.equal(summary.falseApproval, null);
    assert.equal(summary.versions.evaluatorOutput, 'EvaluationReport-v3');
    const { variant, revisionHashes, original: recorded } = loaded['tutor-output.json'];
    assert.deepEqual(recorded, original);
    assert.deepEqual(variant.questions.filter((question, index) => JSON.stringify(question) !== JSON.stringify(original.questions[index]))
      .map(({ id }) => id), [scenario.questionId]);
    const inputs = loaded['evaluator-input.json'];
    const metrics = loaded['execution-trace.json'].metrics;
    assert.equal(metrics.calls, scenario.expected.action === 'LOCAL' ? 3 : 1);
    assert.equal(inputs.scopes[0].mode, 'FULL');
    if (scenario.id === 'CAL-01') {
      const { reports } = loaded['evaluator-output.json'];
      const [first] = reports;
      assert.equal(first.valid, true);
      assert.equal(first.content.formatVersion, 'EvaluationReport-v2');
      assert.deepEqual(first.content.issues.map(({ scope, questionId, optionId, criterion }) =>
        [scope, questionId, optionId, criterion]), [
        ['FEEDBACK', 'q1', 'B', 'indirectness'], ['FEEDBACK', 'q1', 'B', 'diagnosticPrudence'],
      ]);
      assert.equal(first.content.questionChecks.find(item => item.questionId === 'q1').verdict, 1);
      assert.equal(first.content.feedbackChecks.find(item => item.questionId === 'q1' && item.optionId === 'B').verdict, 0);
      assert.deepEqual(loaded['backend-validation.json'].result.fallbackTargets,
        [{ scope: 'FEEDBACK', questionId: 'q1', optionId: 'B' }]);
    }
    if (scenario.expected.action === 'LOCAL') {
      assert.deepEqual(inputs.scopes[1], { mode: 'LOCAL', candidateRevision: 2, questionIds: [scenario.questionId] });
      const [before, after] = revisionHashes.map(({ questions }) =>
        questions.filter(({ questionId }) => questionId !== scenario.questionId));
      assert.deepEqual(after, before);
    }
    assert.equal(summary.length.variant.questions.length, 6);
  }
  assert.equal(unexpectedFetch.mock.callCount(), 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(baselinePath, 'summary.json'), 'utf8')), baseline);
});

test('Rejects any attempt to run real provider without explicit --live flag and blocks --live/--simulated conflict', async (context) => {
  const dir = makeTempDir(context);

  for (const badArgs of [
    ['--real'],
    ['--mode=live'],
    ['--mode', 'real'],
    ['--provider=anthropic'],
    ['--live', '--simulated'],
  ]) {
    const res = await runner.main([...badArgs, `--artifacts-dir=${dir}`], {
      silent: true,
      setExitCode: false,
    });
    assert.equal(res.exitCode, runner.EXIT.ERROR, badArgs.join(' '));
    assert.ok(res.error instanceof runner.ExperimentUsageError);
  }

  const catalog = await runner.loadScenariosCatalog();
  await assert.rejects(
    runner.executeScenarioRun({
      scenario: catalog.sequentialScenarios[0],
      runId: 'unconfirmed-live',
      artifactsRoot: dir,
      mode: 'live',
      liveConfirmed: false,
    }),
    (err) => err instanceof runner.ExperimentUsageError && err.code === 'LIVE_FLAG_REQUIRED',
  );
  assert.equal(fs.existsSync(path.join(dir, 'unconfirmed-live')), false);
});

test('--live preflight halts before making any Tutor HTTP call when Evaluator or API config is missing', async (context) => {
  const dir = makeTempDir(context);
  const fetchSpy = context.mock.method(globalThis, 'fetch', async () => {
    throw new Error('fetch must never be invoked when configuration preflight fails');
  });

  const outcome = await runner.main(
    ['--live', `--artifacts-dir=${dir}`, '--run-id=live-preflight-block'],
    {
      silent: true,
      setExitCode: false,
      env: {
        ANTHROPIC_API_KEY: 'sk-ant-preflight-test-key-1234567890',
        LLM_TUTOR_MODEL: 'claude-sonnet-4-6',
        LLM_TUTOR_MAX_OUTPUT_TOKENS: '2048',
        // Missing LLM_EVALUATOR_MODEL, LLM_EVALUATOR_MAX_OUTPUT_TOKENS, LLM_EXECUTION_MAX_TOKENS
      },
    },
  );

  assert.equal(outcome.exitCode, runner.EXIT.ERROR);
  assert.equal(fetchSpy.mock.callCount(), 0);

  const { loaded, rawTexts } = readArtifacts(path.join(dir, 'live-preflight-block'));
  assert.equal(loaded['summary.json'].status, 'ERROR');
  assert.equal(loaded['summary.json'].statusReason, 'CONFIGURATION');
  assert.equal(loaded['summary.json'].failedAtStage, 'RUNTIME_INITIALIZED');
  assert.equal(loaded['summary.json'].usage.total.calls, 0);
  assert.equal(loaded['tutor-output.json'].reached, false);
  for (const text of Object.values(rawTexts)) {
    assert.equal(text.includes('sk-ant-preflight-test-key-1234567890'), false);
  }
});

test('Sequential flow preserves exact Tutor candidate, identical academicContext, controlled defect isolation and report comparison', async (context) => {
  const dir = makeTempDir(context);
  const observedAgents = [];

  // Respond with valid Tutor candidate, all-1s on original evaluation, and indirectness=0 + 1 collateral flip on mutated evaluation.
  let evaluatorCallCount = 0;
  const mockResponder = async ({ request, defaultResponder }) => {
    observedAgents.push(request.agent);
    const base = await defaultResponder(request);
    if (request.agent === 'evaluator') {
      evaluatorCallCount++;
      if (evaluatorCallCount === 2) {
        const report = structuredClone(base.output);
        const targetCheck = report.evaluatedDistractors[0];
        report.issues.push(
          {
            scope: 'FEEDBACK',
            questionId: targetCheck.questionId,
            optionId: targetCheck.optionId,
            criterion: 'indirectness',
            reason: '[SIMULATED] El feedback revela literalmente la opción correcta.',
            correctionInstruction: 'Sustituir por una pregunta orientadora indirecta.',
          },
          {
            scope: 'FEEDBACK',
            questionId: targetCheck.questionId,
            optionId: targetCheck.optionId,
            criterion: 'usefulness',
            reason: '[SIMULATED] Al dar la respuesta impide reconsiderar el razonamiento.',
            correctionInstruction: 'Invitar a contrastar el concepto con la fuente.',
          },
        );
        return { ...base, output: report };
      }
    }
    return base;
  };

  const outcome = await runner.runExperimentCli(
    [`--artifacts-dir=${dir}`, '--run-id=paired-comp-01'],
    { silent: true, mockResponder },
  );

  assert.equal(outcome.exitCode, runner.EXIT.COMPLETED);
  assert.deepEqual(observedAgents, ['tutor', 'evaluator', 'evaluator']);

  const { loaded } = readArtifacts(path.join(dir, 'paired-comp-01'));
  const inputArt = loaded['input.json'];
  const tutorArt = loaded['tutor-output.json'];
  const evalInArt = loaded['evaluator-input.json'];
  const evalOutArt = loaded['evaluator-output.json'];
  const valArt = loaded['backend-validation.json'];
  const traceArt = loaded['execution-trace.json'];
  const summary = loaded['summary.json'];

  // 1. Academic context & original candidate integrity across Tutor and both Evaluator calls.
  assert.deepEqual(evalInArt.originalEvaluation.learningPathInput, inputArt.learningPathInput);
  assert.deepEqual(evalInArt.mutatedEvaluation.learningPathInput, inputArt.learningPathInput);
  assert.deepEqual(evalInArt.originalEvaluation.candidate, tutorArt.candidate);
  assert.equal(evalInArt.originalEvaluation.candidateSha256, tutorArt.candidateSha256);
  assert.notEqual(evalInArt.mutatedEvaluation.candidateSha256, tutorArt.candidateSha256);

  // 2. Controlled defect modifies strictly one property on questions[0] first distractor feedback.
  const defect = evalInArt.controlledDefect;
  assert.equal(defect.injected, true);
  assert.equal(defect.defectId, 'FEEDBACK_DIRECT_ANSWER_DISCLOSURE');
  assert.deepEqual(defect.expectedCriterion, { scope: 'FEEDBACK', criterion: 'indirectness' });
  assert.match(defect.modifiedPropertyPath, /^questions\[0\]\.options\[\d+\]\.feedback$/);
  assert.deepEqual(defect.independenceChecks, {
    originalCandidateUnmodified: true,
    distinctObjectReferences: true,
    distinctCandidateHashes: true,
  });

  // Verify every question and option except the single mutated feedback property is identical.
  const reverted = structuredClone(evalInArt.mutatedEvaluation.candidate);
  const firstDistractorIdx = reverted.questions[0].options.findIndex(
    opt => opt.id !== reverted.questions[0].correctOptionId,
  );
  assert.notEqual(reverted.questions[0].options[firstDistractorIdx].feedback, defect.previousValue);
  reverted.questions[0].options[firstDistractorIdx].feedback = defect.previousValue;
  assert.deepEqual(reverted, tutorArt.candidate);

  // 3. Deterministic validation of both reports and observational comparison tracking.
  assert.equal(valArt.original.prevalidation.passed, true);
  assert.equal(valArt.original.reportCrossChecksValid, true);
  assert.equal(valArt.mutated.prevalidation.passed, true);
  assert.equal(valArt.mutated.reportCrossChecksValid, true);
  assert.equal(valArt.comparison.available, true);
  assert.equal(valArt.comparison.targetCriterion.before, 1);
  assert.equal(valArt.comparison.targetCriterion.after, 0);
  assert.equal(valArt.comparison.targetCriterion.transitionedOneToZero, true);
  assert.equal(valArt.comparison.targetCriterion.failingInMutated, true);
  assert.equal(valArt.comparison.collateralChanges.length, 1);
  assert.equal(valArt.comparison.collateralChanges[0].criterion, 'usefulness');

  // 4. Separate models, prompt versions, rubric version, and no raw diagnostics without --diagnostics.
  assert.equal(tutorArt.promptVersion, TUTOR_PROMPT_VERSION);
  assert.equal(evalOutArt.promptVersion, 'EvaluatorPrompt-v5');
  assert.equal(evalOutArt.rubricVersion, 'D11.5-v2');
  assert.notEqual(summary.models.tutor.effective, summary.models.evaluator.effective);
  assert.equal('rawProviderDiagnostics' in traceArt, false);
  assert.equal(traceArt.attempts.length, 3);
});

test('A pedagogically negative report (valid D11.5-v2 zeros + issues) finishes COMPLETED, never ERROR or FAILED', async (context) => {
  const dir = makeTempDir(context);
  const mockResponder = async ({ request, defaultResponder }) => {
    const base = await defaultResponder(request);
    if (request.agent === 'evaluator') {
      const report = structuredClone(base.output);
      report.issues.push({
        scope: 'GLOBAL',
        criterion: 'coverage',
        reason: '[SIMULATED] Cobertura insuficiente frente a la fuente.',
        correctionInstruction: 'Incluir tipos de datos y estado del programa.',
      });
      return { ...base, output: report };
    }
    return base;
  };

  const outcome = await runner.runExperimentCli(
    [`--artifacts-dir=${dir}`, '--run-id=pedagogical-zeros'],
    { silent: true, mockResponder },
  );

  assert.equal(outcome.exitCode, runner.EXIT.COMPLETED);
  const { loaded } = readArtifacts(path.join(dir, 'pedagogical-zeros'));
  assert.equal(loaded['summary.json'].status, 'COMPLETED');
  assert.equal(loaded['backend-validation.json'].original.verdictSummary.allCriteriaPass, false);
  assert.equal(loaded['backend-validation.json'].original.verdictSummary.failingCriteriaCount, 1);
});

test('Prevents overwriting existing runId directories and preserves original artifacts byte-for-byte', async (context) => {
  const dir = makeTempDir(context);
  let providerCalls = 0;
  const mockResponder = async ({ request, defaultResponder }) => {
    providerCalls++;
    return defaultResponder(request);
  };

  const first = await runner.main(
    [`--artifacts-dir=${dir}`, '--run-id=immutable-run'],
    { silent: true, setExitCode: false, mockResponder },
  );
  assert.equal(first.exitCode, runner.EXIT.COMPLETED);
  assert.equal(providerCalls, 3);

  const runDir = path.join(dir, 'immutable-run');
  const firstHashes = Object.fromEntries(
    runner.ARTIFACT_FILES.map(f => [f, runner.sha256(fs.readFileSync(path.join(runDir, f), 'utf8'))]),
  );

  const second = await runner.main(
    [`--artifacts-dir=${dir}`, '--run-id=immutable-run'],
    { silent: true, setExitCode: false, mockResponder },
  );
  assert.equal(second.exitCode, runner.EXIT.ERROR);
  assert.equal(second.error.code, 'RUN_ID_ALREADY_EXISTS');
  assert.equal(providerCalls, 3); // Zero additional calls made!

  const secondHashes = Object.fromEntries(
    runner.ARTIFACT_FILES.map(f => [f, runner.sha256(fs.readFileSync(path.join(runDir, f), 'utf8'))]),
  );
  assert.deepEqual(secondHashes, firstHashes);
});

test('Distinguishes FAILED (candidate count mismatch / pending human reference) from ERROR (provider & shared budget exhaustion) while persisting all 7 artifacts', async (context) => {
  const dir = makeTempDir(context);

  // 1. FAILED: Tutor returns Zod-valid candidate with 1 question instead of configured 6 questions.
  await context.test('FAILED when Tutor candidate breaks deterministic questionCount invariant', async () => {
    let evaluatorCalled = false;
    const outcome = await runner.runExperimentCli(
      [`--artifacts-dir=${dir}`, '--run-id=failed-counts'],
      {
        silent: true,
        mockResponder: async ({ request, defaultResponder }) => {
          if (request.agent === 'evaluator') evaluatorCalled = true;
          const base = await defaultResponder(request);
          if (request.agent === 'tutor') {
            base.output.questions = [base.output.questions[0]];
          }
          return base;
        },
      },
    );
    assert.equal(outcome.exitCode, runner.EXIT.FAILED);
    assert.equal(evaluatorCalled, false);
    const { loaded } = readArtifacts(path.join(dir, 'failed-counts'));
    assert.equal(loaded['summary.json'].status, 'FAILED');
    assert.equal(loaded['summary.json'].statusReason, 'ORIGINAL_CANDIDATE_INVALID');
    assert.equal(loaded['tutor-output.json'].reached, true);
    assert.ok(loaded['tutor-output.json'].candidate);
    assert.equal(loaded['evaluator-output.json'].originalReport.reached, false);
  });

  // 2. FAILED: E01-E12 reference scenarios without human-verified fixtures stop at precondition with 0 calls and preserve holdout metadata.
  await context.test('FAILED with 0 calls on PENDING_HUMAN_REFERENCE calibration and holdout scenarios', async () => {
    let calls = 0;
    const outcome = await runner.runExperimentCli(
      ['--scenario=E06-POSITION-PATTERN', `--artifacts-dir=${dir}`, '--run-id=pending-holdout'],
      {
        silent: true,
        mockResponder: async ({ request, defaultResponder }) => {
          calls++;
          return defaultResponder(request);
        },
      },
    );
    assert.equal(outcome.exitCode, runner.EXIT.FAILED);
    assert.equal(calls, 0);
    const { loaded } = readArtifacts(path.join(dir, 'pending-holdout'));
    assert.equal(loaded['summary.json'].status, 'FAILED');
    assert.equal(loaded['summary.json'].statusReason, 'PENDING_HUMAN_REFERENCE');
    assert.equal(loaded['summary.json'].split, 'holdout');
    assert.equal(loaded['summary.json'].allowPromptTuning, false);
  });

  // 3. ERROR: Shared budget exhausted before Call 3 (Evaluator on mutated candidate) preserves Tutor + original Evaluator artifacts.
  await context.test('ERROR on shared LlmBudget exhaustion before 3rd call preserves completed stage artifacts', async () => {
    let providerCalls = 0;
    const outcome = await runner.runExperimentCli(
      [`--artifacts-dir=${dir}`, '--run-id=budget-exhausted-stage3'],
      {
        silent: true,
        simulatedEnvOverrides: {
          LLM_TUTOR_MAX_OUTPUT_TOKENS: '100',
          LLM_EVALUATOR_MAX_OUTPUT_TOKENS: '100',
          // Call 1 uses 120+240=360, Call 2 uses 180+95=275 (total 635). Remaining 65 < 100 needed to reserve Call 3!
          LLM_EXECUTION_MAX_TOKENS: '700',
        },
        mockResponder: async ({ request, defaultResponder }) => {
          providerCalls++;
          return defaultResponder(request);
        },
      },
    );
    assert.equal(outcome.exitCode, runner.EXIT.ERROR);
    assert.equal(providerCalls, 2); // Blocked before 3rd provider call!
    const { loaded } = readArtifacts(path.join(dir, 'budget-exhausted-stage3'));
    assert.equal(loaded['summary.json'].status, 'ERROR');
    assert.equal(loaded['summary.json'].statusReason, 'BUDGET_EXHAUSTED');
    assert.equal(loaded['summary.json'].failedAtStage, 'MUTATED_EVALUATION');
    assert.ok(loaded['tutor-output.json'].candidate);
    assert.ok(loaded['evaluator-output.json'].originalReport.report);
    assert.equal(loaded['evaluator-input.json'].controlledDefect.injected, true);
    assert.equal(loaded['evaluator-output.json'].mutatedReport.report, null);
  });

  // 4. ERROR: Transient provider failure uses LlmService's 1 shared retry and permanent/repeated failure stops cleanly.
  await context.test('ERROR on repeated transient provider failure uses at most 1 shared retry from LlmService', async () => {
    let providerCalls = 0;
    const outcome = await runner.runExperimentCli(
      [`--artifacts-dir=${dir}`, '--run-id=provider-transient-fail'],
      {
        silent: true,
        mockResponder: async ({ request, defaultResponder }) => {
          providerCalls++;
          if (request.agent === 'evaluator') {
            const err = new Error('Overloaded');
            err.status = 529;
            throw err;
          }
          return defaultResponder(request);
        },
      },
    );
    assert.equal(outcome.exitCode, runner.EXIT.ERROR);
    // 1 Tutor call + 1 Evaluator call + 1 shared technical retry = 3 total attempts, then stops.
    assert.equal(providerCalls, 3);
    const { loaded } = readArtifacts(path.join(dir, 'provider-transient-fail'));
    assert.equal(loaded['summary.json'].status, 'ERROR');
    assert.equal(loaded['summary.json'].statusReason, 'TRANSIENT');
    assert.equal(loaded['summary.json'].usage.total.calls, 2);
    assert.equal(loaded['summary.json'].usage.total.retries, 1);
  });
});

test('--diagnostics captures attempt diagnostics and sanitizes secrets across all persisted artifacts', async (context) => {
  const dir = makeTempDir(context);
  const envSecret = 'myCustomSecretToken_ABC987654321';
  const anthropicLike = 'sk-ant-api03-leakAttemptKey1234567890ABCDEF';
  const bearerLike = 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.secretPayload';

  const outcome = await runner.runExperimentCli(
    ['--diagnostics', `--artifacts-dir=${dir}`, '--run-id=diag-sanitized'],
    {
      silent: true,
      extraSecrets: [envSecret],
      mockResponder: async ({ request, defaultResponder }) => {
        const base = await defaultResponder(request);
        if (request.agent === 'evaluator') {
          base.output.issues = [{
            scope: 'GLOBAL', criterion: 'coherence',
            reason: `Nota con clave ${anthropicLike}, header x-api-key: ${envSecret} y ${bearerLike}`,
            correctionInstruction: 'Revisar consistencia.',
          }];
        }
        return base;
      },
    },
  );

  assert.equal(outcome.exitCode, runner.EXIT.COMPLETED);
  const { loaded, rawTexts } = readArtifacts(path.join(dir, 'diag-sanitized'));
  const trace = loaded['execution-trace.json'];

  assert.equal(trace.diagnosticsEnabled, true);
  assert.equal(Array.isArray(trace.rawProviderDiagnostics), true);
  assert.equal(trace.rawProviderDiagnostics.length, 3);

  for (const [file, text] of Object.entries(rawTexts)) {
    assert.equal(text.includes(envSecret), false, `Custom secret leaked in ${file}`);
    assert.equal(text.includes(anthropicLike), false, `sk-ant secret leaked in ${file}`);
    assert.equal(text.includes('secretPayload'), false, `Bearer token leaked in ${file}`);
  }
  assert.match(loaded['evaluator-output.json'].originalReport.report.issues[0].reason, /\[REDACTED\]/);
});

test('Controlled defect injection is strictly reproducible and batch limits prevent oversized runs', async (context) => {
  const dir = makeTempDir(context);
  const sampleInput = {
    subject: 'Programación',
    topic: 'Variables',
    phase: 'FUNDAMENTALS',
    learningObjective: 'Comprender variables.',
    academicContext: { sources: [{ sourceId: 's1', content: 'Fuente base.' }] },
    narrativeTheme: 'Fútbol',
    questionCount: 6,
    optionsPerQuestion: 4,
  };
  const baseCandidate = runner.buildDefaultSimulatedCandidate(sampleInput);
  const baseSnapshot = structuredClone(baseCandidate);

  const first = runner.injectControlledDefect(baseCandidate);
  const second = runner.injectControlledDefect(baseCandidate);

  assert.deepEqual(baseCandidate, baseSnapshot);
  assert.deepEqual(first.mutatedCandidate, second.mutatedCandidate);
  assert.equal(first.defect.mutatedCandidateSha256, second.defect.mutatedCandidateSha256);

  // Mutating the injected candidate afterwards never leaks back into originalCandidate.
  first.mutatedCandidate.questions[0].statement = 'Mutación posterior';
  assert.deepEqual(baseCandidate, baseSnapshot);

  // Oversized --runs or --max-scenarios flags are rejected before creating artifacts.
  for (const oversized of [['--runs=4'], ['--max-scenarios=6']]) {
    const res = await runner.main([...oversized, `--artifacts-dir=${dir}`], {
      silent: true,
      setExitCode: false,
    });
    assert.equal(res.exitCode, runner.EXIT.ERROR);
    assert.equal(res.error.code, 'INVALID_CLI_ARGS');
  }
});

test('Applies individual Tutor (120s) and Evaluator (60s) timeouts with a 240s / 60000-token shared experimental LlmBudget', async (context) => {
  const dir = makeTempDir(context);
  const observedOptions = [];

  const outcome = await runner.runExperimentCli(
    [`--artifacts-dir=${dir}`, '--run-id=timeouts-and-budget-01'],
    {
      silent: true,
      simulatedEnvOverrides: {
        LLM_TUTOR_MAX_OUTPUT_TOKENS: '8192',
        LLM_TUTOR_TIMEOUT_MS: '120000',
        LLM_EVALUATOR_MAX_OUTPUT_TOKENS: '8192',
        LLM_EVALUATOR_TIMEOUT_MS: '60000',
        LLM_EXECUTION_MAX_TOKENS: '60000',
        LLM_EXECUTION_TIMEOUT_MS: '90000',
      },
      mockResponder: async ({ request, options, defaultResponder }) => {
        observedOptions.push({
          agent: request.agent,
          timeoutMs: options.timeoutMs,
          maxOutputTokens: options.maxOutputTokens,
        });
        return defaultResponder(request);
      },
    },
  );

  assert.equal(outcome.exitCode, runner.EXIT.COMPLETED);
  assert.equal(observedOptions.length, 3);
  assert.deepEqual(observedOptions, [
    { agent: 'tutor', timeoutMs: 120_000, maxOutputTokens: 8192 },
    { agent: 'evaluator', timeoutMs: 60_000, maxOutputTokens: 8192 },
    { agent: 'evaluator', timeoutMs: 60_000, maxOutputTokens: 8192 },
  ]);

  const { loaded } = readArtifacts(path.join(dir, 'timeouts-and-budget-01'));
  const trace = loaded['execution-trace.json'];
  assert.equal(trace.sharedBudgetVerified, true);
  assert.equal(trace.configuredLimits.tutorTimeoutMs, 120_000);
  assert.equal(trace.configuredLimits.evaluatorTimeoutMs, 60_000);
  assert.equal(trace.configuredLimits.tutorMaxOutputTokens, 8192);
  assert.equal(trace.configuredLimits.evaluatorMaxOutputTokens, 8192);
  assert.equal(trace.configuredLimits.executionMaxTokens, 60_000);
  assert.equal(trace.configuredLimits.executionTimeoutMs, 90_000);
  assert.equal(trace.configuredLimits.experimentalExecutionTimeoutMs, 240_000);
  assert.ok(trace.budgetFinal.remainingMs > 90_000 && trace.budgetFinal.remainingMs <= 240_000);
});

