import { Inject, Injectable, Logger } from '@nestjs/common';
import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import type { LlmBudget } from '../../../llm/llm-budget';
import { LlmError } from '../../../llm/llm-error';
import { LlmService } from '../../../llm/llm.service';
import { LEARNING_PATH_COLLABORATORS } from './learning-path.collaborators';
import type { LearningPathCollaborators, StructuralValidation } from './learning-path.collaborators';
import type { LearningPathEvidence } from './learning-path-evidence';
import { consolidateEvaluation, evaluationProvenance, inspectTargetedRevision } from './evaluation-revision';
import { fullEvaluationScope } from '../../validators/evaluation-report.validator';
import {
  evaluationResultSchema,
  fallbackReplacementsSchema,
  learningPathCandidateSchema,
  learningPathInputSchema,
  targetedCorrectionOutputSchema,
} from './learning-path.contracts';
import type {
  CorrectionEvidence,
  CorrectionInput,
  EvaluationResult,
  EvaluationScope,
  LearningPathCandidate,
  LearningPathInput,
  PreparationErrorCode,
  PreparationResult,
} from './learning-path.contracts';

type CandidateReport<T> = { candidateRevision: number; report: T };

const State = Annotation.Root({
  input: Annotation<LearningPathInput>(),
  budget: Annotation<LlmBudget>(),
  evidence: Annotation<LearningPathEvidence | undefined>(),
  candidate: Annotation<LearningPathCandidate | null>(),
  candidateRevision: Annotation<number>(),
  structure: Annotation<StructuralValidation | null>(),
  report: Annotation<CandidateReport<unknown> | null>(),
  validatedReport: Annotation<CandidateReport<EvaluationResult> | null>(),
  evaluationScope: Annotation<EvaluationScope | null>(),
  previousEvaluation: Annotation<EvaluationResult | null>(),
  correction: Annotation<CorrectionInput | null>(),
  correctionRounds: Annotation<0 | 1>(),
  structuralRecoveryUsed: Annotation<boolean>(),
  correctionMode: Annotation<CorrectionInput['mode'] | null>(),
  result: Annotation<PreparationResult | null>(),
});

type GraphState = typeof State.State;

type PreparationFailure = Extract<PreparationResult, { status: 'ERROR' }>;

function errorResult(code: PreparationErrorCode, cause?: LlmError): PreparationFailure {
  return { status: 'ERROR', error: cause ? { code, llmCode: cause.code } : { code } };
}

function agentError(error: unknown, invalid: PreparationErrorCode): PreparationFailure {
  if (!(error instanceof LlmError)) return errorResult('ORCHESTRATION_FAILURE');
  if (error.code === 'BUDGET_EXHAUSTED') return errorResult('BUDGET_EXHAUSTED', error);
  if (error.code === 'INVALID_OUTPUT') return errorResult(invalid, error);
  return errorResult('LLM_FAILURE', error);
}

@Injectable()
export class LearningPathGraph {
  private readonly logger = new Logger(LearningPathGraph.name);
  private readonly experimentalTutorOnly = process.env.NODE_ENV !== 'production'
    && process.env.THINKAGORA_EXPERIMENTAL_TUTOR_ONLY === 'true';
  private readonly graph;

  constructor(
    @Inject(LlmService) private readonly llm: LlmService,
    @Inject(LEARNING_PATH_COLLABORATORS) collaborators: LearningPathCollaborators | null,
  ) {
    this.graph = collaborators ? this.compile(collaborators) : null;
  }

  async execute(input: LearningPathInput, evidence?: LearningPathEvidence): Promise<PreparationResult> {
    if (evidence) evidence.tutorOnly = this.experimentalTutorOnly;
    if (!this.graph) return errorResult('NOT_CONFIGURED');
    const parsed = learningPathInputSchema.safeParse(input);
    if (!parsed.success) return errorResult('INVALID_INPUT');

    try {
      const budget = this.llm.createBudget(Boolean(evidence), evidence?.captureInvalidOutput
        ? parsed.data.academicContext.sources.map(({ content }) => content) : undefined);
      if (evidence) evidence.budget = budget;
      const state = await this.graph.invoke({
        input: parsed.data,
        budget,
        evidence,
        candidate: null,
        candidateRevision: 0,
        structure: null,
        report: null,
        validatedReport: null,
        evaluationScope: null,
        previousEvaluation: null,
        correction: null,
        correctionRounds: 0,
        structuralRecoveryUsed: false,
        correctionMode: null,
        result: null,
      }, { recursionLimit: 24 });
      return state.result ?? errorResult('ORCHESTRATION_FAILURE');
    } catch (error) {
      return agentError(error, 'INVALID_CANDIDATE');
    }
  }

  private compile({ tutor, evaluator, validation }: LearningPathCollaborators) {
    const logEvaluationDecision = (
      state: GraphState,
      stage: 'evaluate' | 'validate-report' | 'decide' | 'fallback',
      decision: 'APPROVE' | 'CORRECT' | 'FALLBACK' | 'REJECT',
      code: string,
      reason: string,
      substitutedDistractors?: number,
    ) => {
      const report = state.validatedReport?.candidateRevision === state.candidateRevision
        ? state.validatedReport.report
        : null;
      const failedCriteria: Record<'QUESTION' | 'FEEDBACK' | 'GLOBAL', Record<string, number>> = {
        QUESTION: {}, FEEDBACK: {}, GLOBAL: {},
      };
      for (const { scope, criterion } of report?.issues ?? []) {
        failedCriteria[scope][criterion] = (failedCriteria[scope][criterion] ?? 0) + 1;
      }
      const affectedDistractors = report?.feedbackChecks.filter(({ verdict }) => verdict === 0).length;
      const event = {
        event: 'learning-path.evaluation-decision',
        executionId: state.budget.executionId,
        candidateRevision: state.candidateRevision,
        correctionRounds: state.correctionRounds,
        structuralRecoveryUsed: state.structuralRecoveryUsed,
        evaluation: state.correctionRounds === 0 ? 'initial' : 'reevaluation',
        stage, decision, code, reason, failedCriteria, evaluationScope: state.evaluationScope,
        ...(affectedDistractors === undefined ? {} : { affectedDistractors }),
        ...(substitutedDistractors === undefined ? {} : { substitutedDistractors }),
      };
      state.evidence?.decisions.push(event);
      this.logger.log(event);
    };

    const correctionFailure = (state: GraphState, stage: string, result: PreparationFailure, details?: {
      reason?: string; expectedCount?: number; receivedCount?: number; validationCodes?: string[];
    }) => {
      const event = {
        event: 'learning-path.correction-rejected', executionId: state.budget.executionId,
        stage, mode: state.correction?.mode ?? state.correctionMode, candidateRevision: state.candidateRevision,
        ...result.error, ...details,
      };
      state.evidence?.decisions.push(event);
      this.logger.log(event);
      return { result };
    };

    const correctionPlan = (state: GraphState, candidate: LearningPathCandidate, evidence: CorrectionEvidence) => {
      if (state.correctionRounds === 1) return null;
      const plan = validation.planCorrection(
        structuredClone(state.input), structuredClone(candidate), structuredClone(evidence),
      );
      return plan && { ...plan, ...evidence, candidate, learningPathInput: state.input };
    };

    const regenerateFromInput = (state: GraphState) => {
      state.evidence?.decisions.push({
        stage: 'generate', decision: 'RECOVER_STRUCTURE', reason: 'INVALID_OUTPUT', mode: 'FULL_REGENERATION',
      });
      return {
        correction: {
          mode: 'FULL_REGENERATION',
          cause: 'INVALID_OUTPUT',
          learningPathInput: state.input,
        } satisfies CorrectionInput,
      };
    };

    return new StateGraph(State)
      .addNode('generate', async (state) => {
        try {
          this.llm.assertCanGenerate('tutor', state.budget);
          const candidate = learningPathCandidateSchema.safeParse(
            await tutor.generate(structuredClone(state.input), state.budget),
          );
          return candidate.success
            ? { candidate: candidate.data, candidateRevision: 1 }
            : regenerateFromInput(state);
        } catch (error) {
          if (error instanceof LlmError && error.code === 'INVALID_OUTPUT') return regenerateFromInput(state);
          return { result: agentError(error, 'INVALID_CANDIDATE') };
        }
      })
      .addNode('validateCandidate', (state) => {
        const failure = errorResult('INVALID_CANDIDATE');
        try {
          if (!state.candidate) {
            return state.correctionRounds === 1 || state.structuralRecoveryUsed
              ? correctionFailure(state, 'validate-candidate', failure)
              : { result: failure };
          }
          state.evidence?.candidates.push({ candidateRevision: state.candidateRevision, content: state.candidate });
          const structure = validation.validateCandidate(structuredClone(state.input), structuredClone(state.candidate));
          state.evidence?.decisions.push({
            stage: 'validate-candidate', candidateRevision: state.candidateRevision, valid: structure.valid,
            ...(!structure.valid ? { validationCodes: structure.codes } : {}),
          });
          if (structure.valid && this.experimentalTutorOnly) {
            return {
              structure,
              result: { status: 'EXPERIMENTAL', learningPath: state.candidate } as const,
            };
          }
          if (structure.valid) return { structure };
          if (state.correctionRounds === 1 || state.structuralRecoveryUsed) {
            return { structure, ...correctionFailure(state, 'validate-candidate', failure, { validationCodes: structure.codes }) };
          }
          const correction = correctionPlan(state, state.candidate, { diagnostics: structure.diagnostics });
          return { structure, correction, result: correction ? null : failure };
        } catch (error) {
          if (state.correctionRounds === 0 && !state.structuralRecoveryUsed) throw error;
          return correctionFailure(state, 'validate-candidate', agentError(error, 'INVALID_CANDIDATE'));
        }
      })
      .addNode('evaluate', async (state) => {
        if (!state.candidate || !state.structure?.valid) return { result: errorResult('INVALID_CANDIDATE') };
        const evaluationScope = state.evaluationScope ?? fullEvaluationScope(state.candidate, state.candidateRevision);
        try {
          this.llm.assertCanGenerate('evaluator', state.budget);
          state.evidence?.evaluationInputs.push(evaluationScope);
          const report = await evaluator.evaluate(
            structuredClone(state.input), structuredClone(state.candidate), state.budget, structuredClone(evaluationScope),
            state.correctionRounds === 0 ? 'evaluate' : 'reevaluate',
          );
          return { evaluationScope, report: { candidateRevision: state.candidateRevision, report } };
        } catch (error) {
          const result = agentError(error, 'INVALID_REPORT');
          logEvaluationDecision(state, 'evaluate', 'REJECT', result.error.code, result.error.llmCode ?? result.error.code);
          return state.correctionRounds === 1 ? correctionFailure(state, 'reevaluate', result) : { result };
        }
      })
      .addNode('validateReport', (state) => {
        if (!state.candidate || !state.evaluationScope || state.report?.candidateRevision !== state.candidateRevision) {
          logEvaluationDecision(state, 'validate-report', 'REJECT', 'INVALID_REPORT', 'REPORT_REVISION_MISMATCH');
          return { result: errorResult('INVALID_REPORT') };
        }
        const parsed = evaluationResultSchema.safeParse(state.report.report);
        const valid = parsed.success && validation.validateReport(
          structuredClone(state.input), structuredClone(state.candidate), structuredClone(parsed.data), structuredClone(state.evaluationScope),
        );
        if (parsed.success) state.evidence?.reports.push({
          candidateRevision: state.candidateRevision, content: parsed.data, valid,
        });
        if (!parsed.success || !valid) {
          logEvaluationDecision(
            state, 'validate-report', 'REJECT', 'INVALID_REPORT', parsed.success ? 'REPORT_CONTEXT' : 'REPORT_SCHEMA',
          );
          return { result: errorResult('INVALID_REPORT') };
        }
        const previous = state.previousEvaluation;
        if (state.evaluationScope.mode === 'LOCAL' && (!previous || previous.scope.candidateRevision !== state.candidateRevision - 1)) {
          logEvaluationDecision(state, 'validate-report', 'REJECT', 'INVALID_REPORT', 'MISSING_PREVIOUS_EVALUATION');
          return { result: errorResult('INVALID_REPORT') };
        }
        const report = previous ? consolidateEvaluation(state.candidate, previous, parsed.data) : parsed.data;
        state.evidence?.evaluationProvenance.push(
          evaluationProvenance(report, state.evaluationScope, previous?.scope.candidateRevision),
        );
        return { validatedReport: { candidateRevision: state.candidateRevision, report } };
      })
      .addNode('decide', (state) => {
        const report = state.validatedReport?.report;
        if (!state.candidate || !state.structure?.valid || !report
          || state.validatedReport?.candidateRevision !== state.candidateRevision) {
          logEvaluationDecision(state, 'decide', 'REJECT', 'INVALID_REPORT', 'CANDIDATE_OR_REPORT_NOT_READY');
          return { result: errorResult('INVALID_REPORT') };
        }
        const questionsAndGlobalPass = Object.values(report.globalChecks).every(value => value === 1)
          && report.questionChecks.every(({ verdict }) => verdict === 1);
        const failedDistractors = report.feedbackChecks.filter(({ verdict }) => verdict === 0);
        if (questionsAndGlobalPass && failedDistractors.length === 0 && report.issues.length === 0) {
          logEvaluationDecision(state, 'decide', 'APPROVE', 'APPROVED', 'ALL_CRITERIA_PASS');
          return { result: { status: 'APPROVED', learningPath: state.candidate, fallbackTargets: [] } as const };
        }
        const onlyFeedbackFails = questionsAndGlobalPass && failedDistractors.length > 0 && report.issues.length > 0
          && report.issues.every(issue => issue.scope === 'FEEDBACK');
        if (onlyFeedbackFails && (state.correctionRounds === 1 || failedDistractors.length === 1)) return {};
        if (state.correctionRounds === 1) {
          logEvaluationDecision(state, 'decide', 'REJECT', 'PERSISTENT_DEFECTS', 'DEFECTS_AFTER_CORRECTION');
          return { result: errorResult('PERSISTENT_DEFECTS') };
        }
        const correction = correctionPlan(state, state.candidate, { issues: report.issues });
        if (!correction) {
          logEvaluationDecision(state, 'decide', 'REJECT', 'PERSISTENT_DEFECTS', 'NO_CORRECTION_PLAN');
          return { result: errorResult('PERSISTENT_DEFECTS') };
        }
        logEvaluationDecision(state, 'decide', 'CORRECT', 'CORRECTION_REQUIRED', correction.mode);
        return { correction };
      })
      .addNode('correct', async (state) => {
        const failure = errorResult('INVALID_CORRECTION');
        const correction = state.correction;
        const pedagogical = state.validatedReport !== null;
        if (!correction || (pedagogical ? state.correctionRounds === 1 : state.structuralRecoveryUsed)) {
          return correctionFailure(state, 'correct', failure, { reason: 'INVALID_CORRECTION_STATE' });
        }
        const reset = {
          correctionRounds: pedagogical ? 1 as const : state.correctionRounds,
          structuralRecoveryUsed: state.structuralRecoveryUsed || !pedagogical,
          correctionMode: correction.mode,
          structure: null,
          report: null,
          validatedReport: null,
          evaluationScope: null,
          previousEvaluation: null,
          correction: null,
        };
        let stage = pedagogical ? 'verify-correction-budget' : 'correct';
        try {
          state.evidence?.decisions.push({
            stage: 'correct', candidateRevision: state.candidateRevision, decision: pedagogical ? 'CORRECT' : 'RECOVER_STRUCTURE',
            mode: correction.mode,
            ...(correction.mode === 'TARGETED' ? { authorizedQuestionIds: correction.authorizedQuestionIds } : {}),
          });
          const correct = () => {
            stage = 'correct';
            this.llm.assertCanGenerate('tutor', state.budget);
            return tutor.correct(structuredClone(correction), state.budget, state.candidateRevision || undefined);
          };
          if (!pedagogical) state.budget.allowStructuralRecovery();
          const output = await (pedagogical ? this.llm.verifyAfterCorrection(state.budget, correct) : correct());
          stage = 'correction-output';
          if (correction.mode === 'FULL_REGENERATION') {
            const candidate = learningPathCandidateSchema.safeParse(output);
            return candidate.success
              ? { ...reset, candidate: candidate.data, candidateRevision: state.candidateRevision + 1 }
              : { ...reset, ...correctionFailure(state, 'correction-output', failure, { reason: 'CANDIDATE_SCHEMA' }) };
          }
          const replacements = targetedCorrectionOutputSchema.safeParse(output);
          if (!replacements.success) {
            return { ...reset, ...correctionFailure(state, 'correction-output', failure, { reason: 'REPLACEMENTS_SCHEMA' }) };
          }
          state.evidence?.replacements.push({ candidateRevision: state.candidateRevision, content: replacements.data });
          stage = 'apply-replacements';
          const applied = validation.applyCorrection(structuredClone(correction), replacements.data);
          if ('reason' in applied) {
            return { ...reset, ...correctionFailure(state, 'apply-replacements', failure, {
              reason: applied.reason,
              expectedCount: correction.authorizedQuestionIds.length,
              receivedCount: replacements.data.questionReplacements.length,
            }) };
          }
          const revision = learningPathCandidateSchema.safeParse(applied.candidate);
          const checked = revision.success && inspectTargetedRevision(
            correction.candidate, revision.data, correction.authorizedQuestionIds,
          );
          if (!revision.success || !checked) {
            return { ...reset, ...correctionFailure(state, 'apply-replacements', failure, { reason: 'REVISION_INVARIANTS' }) };
          }
          if (!checked.modifiedQuestionIds.length) {
            logEvaluationDecision(state, 'decide', 'REJECT', 'PERSISTENT_DEFECTS', 'NO_QUESTION_CHANGED');
            return { ...reset, result: errorResult('PERSISTENT_DEFECTS') };
          }
          const candidateRevision = state.candidateRevision + 1;
          const previous = state.validatedReport?.report;
          const local = previous && checked.modifiedQuestionIds.length < revision.data.questions.length
            && previous.issues.every(issue => issue.scope !== 'GLOBAL');
          state.evidence?.decisions.push({
            stage: 'apply-replacements', candidateRevision, ...checked, nextEvaluation: local ? 'LOCAL' : 'FULL',
          });
          return {
            ...reset, candidate: revision.data, candidateRevision,
            ...(local ? {
              evaluationScope: { mode: 'LOCAL' as const, candidateRevision, questionIds: checked.modifiedQuestionIds },
              previousEvaluation: previous,
            } : {}),
          };
        } catch (error) {
          return { ...reset, ...correctionFailure(state, stage, agentError(error, 'INVALID_CORRECTION')) };
        }
      })
      .addNode('fallback', (state) => {
        const rejectFallback = (code: 'INVALID_REPORT' | 'FALLBACK_REJECTED', reason: string) => {
          logEvaluationDecision(state, 'fallback', 'REJECT', code, reason, 0);
          return { result: errorResult(code) };
        };
        if (!state.candidate || state.validatedReport?.candidateRevision !== state.candidateRevision) {
          return rejectFallback('INVALID_REPORT', 'REPORT_REVISION_MISMATCH');
        }
        // decide only routes here with an approved question/global evaluation and eligible feedback issues.
        const report = state.validatedReport.report;
        const issues = report.issues.filter(issue => issue.scope === 'FEEDBACK');
        const targetKey = (questionId: string, optionId: string) => JSON.stringify([questionId, optionId]);
        const targets = new Map(issues.map(({ questionId, optionId }) => [
          targetKey(questionId, optionId),
          { scope: 'FEEDBACK' as const, questionId, optionId },
        ]));
        const checks = new Map(report.feedbackChecks.map(check => [targetKey(check.questionId, check.optionId), check.verdict]));
        if (issues.some(issue => checks.get(targetKey(issue.questionId, issue.optionId)) !== 0)
          || [...checks].some(([key, verdict]) => verdict === 0 && !targets.has(key))) {
          return rejectFallback('INVALID_REPORT', 'FEEDBACK_ISSUES_MISMATCH');
        }

        const replacements = fallbackReplacementsSchema.safeParse(validation.applyFallback(
          structuredClone(state.input), structuredClone(state.candidate), structuredClone(issues),
        ));
        if (!replacements.success || replacements.data.length !== targets.size) {
          return rejectFallback('FALLBACK_REJECTED', 'REPLACEMENTS_SCHEMA_OR_COUNT');
        }

        const learningPath = structuredClone(state.candidate);
        const appliedTargets = new Set<string>();
        for (const { questionId, optionId, feedback } of replacements.data) {
          const key = targetKey(questionId, optionId);
          const [question, ...otherQuestions] = learningPath.questions.filter(item => item.id === questionId);
          if (!targets.has(key) || appliedTargets.has(key) || !question || otherQuestions.length
            || question.correctOptionId === optionId) {
            return rejectFallback('FALLBACK_REJECTED', 'INVALID_REPLACEMENT_TARGET');
          }
          const [option, ...otherOptions] = question.options.filter(item => item.id === optionId);
          if (!option || otherOptions.length) return rejectFallback('FALLBACK_REJECTED', 'INVALID_REPLACEMENT_OPTION');
          option.feedback = feedback;
          appliedTargets.add(key);
        }

        logEvaluationDecision(
          state, 'fallback', 'FALLBACK', 'APPROVED_WITH_FALLBACK',
          state.correctionRounds === 0 ? 'SINGLE_DISTRACTOR' : 'RESIDUAL_FEEDBACK', appliedTargets.size,
        );
        return { result: {
          status: 'APPROVED',
          learningPath,
          fallbackTargets: [...targets.values()],
        } as const };
      })
      .addEdge(START, 'generate')
      .addConditionalEdges('generate',
        state => state.result ? END : state.correction ? 'correct' : 'validateCandidate',
        [END, 'correct', 'validateCandidate'])
      .addConditionalEdges('validateCandidate',
        state => state.result ? END : state.correction ? 'correct' : 'evaluate',
        [END, 'correct', 'evaluate'])
      .addConditionalEdges('evaluate', state => state.result ? END : 'validateReport', [END, 'validateReport'])
      .addConditionalEdges('validateReport', state => state.result ? END : 'decide', [END, 'decide'])
      .addConditionalEdges('decide',
        state => state.result ? END : state.correction ? 'correct' : 'fallback',
        [END, 'correct', 'fallback'])
      .addConditionalEdges('correct', state => state.result ? END : 'validateCandidate', [END, 'validateCandidate'])
      .addEdge('fallback', END)
      .compile();
  }
}
