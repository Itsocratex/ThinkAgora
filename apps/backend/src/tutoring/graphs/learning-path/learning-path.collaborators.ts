import type { LlmBudget } from '../../../llm/llm-budget';
import type {
  CorrectionEvidence,
  CorrectionInput,
  CorrectionOutput,
  CorrectionPlan,
  EvaluationResult,
  EvaluationScope,
  FallbackReplacements,
  FeedbackIssue,
  LearningPathCandidate,
  LearningPathInput,
  TargetedCorrectionOutput,
} from './learning-path.contracts';

export const LEARNING_PATH_COLLABORATORS = Symbol('LEARNING_PATH_COLLABORATORS');

export type StructuralValidation = { valid: true } | { valid: false; diagnostics: string[]; codes?: string[] };

export type CorrectionApplication =
  | { candidate: LearningPathCandidate }
  | { reason: 'REPLACEMENT_MISSING' | 'REPLACEMENT_UNAUTHORIZED' | 'REPLACEMENT_DUPLICATE' | 'INVALID_TARGET_PLAN' };

export interface LearningPathCollaborators {
  tutor: {
    generate(input: LearningPathInput, budget: LlmBudget): Promise<LearningPathCandidate>;
    correct(input: CorrectionInput, budget: LlmBudget, candidateRevision?: number): Promise<CorrectionOutput>;
  };
  evaluator: {
    evaluate(input: LearningPathInput, candidate: LearningPathCandidate, budget: LlmBudget, scope: EvaluationScope,
      stage?: 'evaluate' | 'reevaluate'): Promise<EvaluationResult>;
  };
  validation: {
    validateCandidate(input: LearningPathInput, candidate: LearningPathCandidate): StructuralValidation;
    validateReport(input: LearningPathInput, candidate: LearningPathCandidate, report: EvaluationResult, scope: EvaluationScope): boolean;
    planCorrection(input: LearningPathInput, candidate: LearningPathCandidate, evidence: CorrectionEvidence): CorrectionPlan | null;
    applyCorrection(
      input: Extract<CorrectionInput, { mode: 'TARGETED' }>,
      replacements: TargetedCorrectionOutput,
    ): CorrectionApplication;
    applyFallback(
      input: LearningPathInput,
      candidate: LearningPathCandidate,
      issues: FeedbackIssue[],
    ): FallbackReplacements | null;
  };
}
