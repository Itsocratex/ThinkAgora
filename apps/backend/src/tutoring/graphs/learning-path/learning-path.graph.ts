import { Inject, Injectable } from '@nestjs/common';
import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import type { LlmBudget } from '../../../llm/llm-budget';
import { LlmError } from '../../../llm/llm-error';
import { LlmService } from '../../../llm/llm.service';
import { LEARNING_PATH_COLLABORATORS } from './learning-path.collaborators';
import type { LearningPathCollaborators, StructuralValidation } from './learning-path.collaborators';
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
  LearningPathCandidate,
  LearningPathInput,
  PreparationErrorCode,
  PreparationResult,
} from './learning-path.contracts';

type CandidateReport<T> = { candidateRevision: number; report: T };

const State = Annotation.Root({
  input: Annotation<LearningPathInput>(),
  budget: Annotation<LlmBudget>(),
  candidate: Annotation<LearningPathCandidate | null>(),
  candidateRevision: Annotation<number>(),
  structure: Annotation<StructuralValidation | null>(),
  report: Annotation<CandidateReport<unknown> | null>(),
  validatedReport: Annotation<CandidateReport<EvaluationResult> | null>(),
  correction: Annotation<CorrectionInput | null>(),
  correctionRounds: Annotation<0 | 1>(),
  result: Annotation<PreparationResult | null>(),
});

type GraphState = typeof State.State;

function errorResult(code: PreparationErrorCode, cause?: LlmError): PreparationResult {
  return { status: 'ERROR', error: cause ? { code, llmCode: cause.code } : { code } };
}

function agentError(error: unknown, invalid: PreparationErrorCode): PreparationResult {
  if (!(error instanceof LlmError)) return errorResult('ORCHESTRATION_FAILURE');
  if (error.code === 'BUDGET_EXHAUSTED') return errorResult('BUDGET_EXHAUSTED', error);
  if (error.code === 'INVALID_OUTPUT') return errorResult(invalid, error);
  return errorResult('LLM_FAILURE', error);
}

@Injectable()
export class LearningPathGraph {
  private readonly experimentalTutorOnly = process.env.NODE_ENV !== 'production'
    && process.env.THINKAGORA_EXPERIMENTAL_TUTOR_ONLY === 'true';
  private readonly graph;

  constructor(
    @Inject(LlmService) private readonly llm: LlmService,
    @Inject(LEARNING_PATH_COLLABORATORS) collaborators: LearningPathCollaborators | null,
  ) {
    this.graph = collaborators ? this.compile(collaborators) : null;
  }

  async execute(input: LearningPathInput): Promise<PreparationResult> {
    if (!this.graph) return errorResult('NOT_CONFIGURED');
    const parsed = learningPathInputSchema.safeParse(input);
    if (!parsed.success) return errorResult('INVALID_INPUT');

    try {
      const state = await this.graph.invoke({
        input: parsed.data,
        budget: this.llm.createBudget(),
        candidate: null,
        candidateRevision: 0,
        structure: null,
        report: null,
        validatedReport: null,
        correction: null,
        correctionRounds: 0,
        result: null,
      }, { recursionLimit: 24 });
      return state.result ?? errorResult('ORCHESTRATION_FAILURE');
    } catch (error) {
      return agentError(error, 'INVALID_CANDIDATE');
    }
  }

  private compile({ tutor, evaluator, validation }: LearningPathCollaborators) {
    const correctionPlan = (state: GraphState, candidate: LearningPathCandidate, evidence: CorrectionEvidence) => {
      if (state.correctionRounds === 1) return null;
      const plan = validation.planCorrection(
        structuredClone(state.input), structuredClone(candidate), structuredClone(evidence),
      );
      return plan && { ...plan, ...evidence, candidate, learningPathInput: state.input };
    };

    const regenerateFromInput = (state: GraphState) => ({
      correction: {
        mode: 'FULL_REGENERATION',
        cause: 'INVALID_OUTPUT',
        learningPathInput: state.input,
      } satisfies CorrectionInput,
    });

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
        if (!state.candidate) return { result: errorResult('INVALID_CANDIDATE') };
        const structure = validation.validateCandidate(structuredClone(state.input), structuredClone(state.candidate));
        if (structure.valid && this.experimentalTutorOnly) {
          return {
            structure,
            result: {
              status: 'EXPERIMENTAL',
              learningPath: state.candidate,
              generation: state.budget.lastSuccessfulOutput,
              metrics: state.budget.snapshot(),
            } as const,
          };
        }
        if (structure.valid) return { structure };
        const correction = correctionPlan(state, state.candidate, { diagnostics: structure.diagnostics });
        return { structure, correction, result: correction ? null : errorResult('INVALID_CANDIDATE') };
      })
      .addNode('evaluate', async (state) => {
        if (!state.candidate || !state.structure?.valid) return { result: errorResult('INVALID_CANDIDATE') };
        try {
          this.llm.assertCanGenerate('evaluator', state.budget);
          const report = await evaluator.evaluate(
            structuredClone(state.input), structuredClone(state.candidate), state.budget,
          );
          return { report: { candidateRevision: state.candidateRevision, report } };
        } catch (error) {
          return { result: agentError(error, 'INVALID_REPORT') };
        }
      })
      .addNode('validateReport', (state) => {
        if (!state.candidate || state.report?.candidateRevision !== state.candidateRevision) {
          return { result: errorResult('INVALID_REPORT') };
        }
        const parsed = evaluationResultSchema.safeParse(state.report.report);
        if (!parsed.success || !validation.validateReport(
          structuredClone(state.input), structuredClone(state.candidate), structuredClone(parsed.data),
        )) {
          return { result: errorResult('INVALID_REPORT') };
        }
        return { validatedReport: { candidateRevision: state.candidateRevision, report: parsed.data } };
      })
      .addNode('decide', (state) => {
        const report = state.validatedReport?.report;
        if (!state.candidate || !state.structure?.valid || !report
          || state.validatedReport?.candidateRevision !== state.candidateRevision) {
          return { result: errorResult('INVALID_REPORT') };
        }
        const questionsAndGlobalPass = Object.values(report.globalChecks).every(value => value === 1)
          && report.questionChecks.every(({ criteria }) => Object.values(criteria).every(value => value === 1));
        const feedbackPass = report.feedbackChecks.every(({ criteria }) => Object.values(criteria).every(value => value === 1));
        if (questionsAndGlobalPass && feedbackPass && report.issues.length === 0) {
          return { result: { status: 'APPROVED', learningPath: state.candidate, fallbackTargets: [] } as const };
        }
        if (state.correctionRounds === 1) {
          if (questionsAndGlobalPass && !feedbackPass && report.issues.length > 0
            && report.issues.every(issue => issue.scope === 'FEEDBACK')) return {};
          return { result: errorResult('PERSISTENT_DEFECTS') };
        }
        const correction = correctionPlan(state, state.candidate, { issues: report.issues });
        return { correction, result: correction ? null : errorResult('PERSISTENT_DEFECTS') };
      })
      .addNode('correct', async (state) => {
        if (!state.correction || state.correctionRounds === 1) return { result: errorResult('INVALID_CORRECTION') };
        const reset = {
          correctionRounds: 1 as const,
          structure: null,
          report: null,
          validatedReport: null,
          correction: null,
        };
        try {
          this.llm.assertCanGenerate('tutor', state.budget);
          const output = await tutor.correct(structuredClone(state.correction), state.budget);
          if (state.correction.mode === 'FULL_REGENERATION') {
            const candidate = learningPathCandidateSchema.safeParse(output);
            return candidate.success
              ? { ...reset, candidate: candidate.data, candidateRevision: state.candidateRevision + 1 }
              : { ...reset, result: errorResult('INVALID_CORRECTION') };
          }
          const replacements = targetedCorrectionOutputSchema.safeParse(output);
          const candidate = replacements.success && learningPathCandidateSchema.safeParse(
            validation.applyCorrection(structuredClone(state.correction), replacements.data),
          );
          return candidate && candidate.success
            ? { ...reset, candidate: candidate.data, candidateRevision: state.candidateRevision + 1 }
            : { ...reset, result: errorResult('INVALID_CORRECTION') };
        } catch (error) {
          return { ...reset, result: agentError(error, 'INVALID_CORRECTION') };
        }
      })
      .addNode('fallback', (state) => {
        if (!state.candidate || state.validatedReport?.candidateRevision !== state.candidateRevision) {
          return { result: errorResult('INVALID_REPORT') };
        }
        // This node is reachable only from the residual-feedback branch of decide.
        const report = state.validatedReport.report;
        const issues = report.issues.filter(issue => issue.scope === 'FEEDBACK');
        const targetKey = (questionId: string, optionId: string) => JSON.stringify([questionId, optionId]);
        const targets = new Map(issues.map(({ questionId, optionId }) => [
          targetKey(questionId, optionId),
          { scope: 'FEEDBACK' as const, questionId, optionId },
        ]));
        const checks = new Map(report.feedbackChecks.map(check => [targetKey(check.questionId, check.optionId), check.criteria]));
        if (issues.some(issue => checks.get(targetKey(issue.questionId, issue.optionId))?.[issue.criterion] !== 0)
          || [...checks].some(([key, criteria]) => Object.values(criteria).includes(0) && !targets.has(key))) {
          return { result: errorResult('INVALID_REPORT') };
        }

        const replacements = fallbackReplacementsSchema.safeParse(validation.applyFallback(
          structuredClone(state.input), structuredClone(state.candidate), structuredClone(issues),
        ));
        if (!replacements.success || replacements.data.length !== targets.size) {
          return { result: errorResult('FALLBACK_REJECTED') };
        }

        const learningPath = structuredClone(state.candidate);
        const appliedTargets = new Set<string>();
        for (const { questionId, optionId, feedback } of replacements.data) {
          const key = targetKey(questionId, optionId);
          const [question, ...otherQuestions] = learningPath.questions.filter(item => item.id === questionId);
          if (!targets.has(key) || appliedTargets.has(key) || !question || otherQuestions.length
            || question.correctOptionId === optionId) {
            return { result: errorResult('FALLBACK_REJECTED') };
          }
          const [option, ...otherOptions] = question.options.filter(item => item.id === optionId);
          if (!option || otherOptions.length) return { result: errorResult('FALLBACK_REJECTED') };
          option.feedback = feedback;
          appliedTargets.add(key);
        }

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
