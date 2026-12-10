import { z } from 'zod';
import type { LlmErrorCode } from '../../../llm/llm-error';

const text = z.string().min(1).refine(value => value.trim().length > 0);
const ids = z.array(text).min(1);

export const learningPathInputSchema = z.strictObject({
  subject: text,
  topic: text,
  phase: z.literal('FUNDAMENTALS'),
  learningObjective: text,
  academicContext: z.strictObject({
    sources: z.array(z.strictObject({ sourceId: text, content: text })).min(1),
  }),
  narrativeTheme: text,
  questionCount: z.number().int().positive(),
  optionsPerQuestion: z.number().int().min(2),
});

const questionSchema = z.strictObject({
  id: text,
  conceptIds: ids,
  statement: text,
  options: z.array(z.strictObject({
    id: text,
    text,
    possibleMisconception: text.optional(),
    feedback: text.optional(),
  })).min(2),
  correctOptionId: text,
  academicJustification: text,
  sourceIds: ids,
});

export const learningPathCandidateSchema = z.strictObject({
  conceptualPlan: z.strictObject({
    prioritizationRationale: text,
    concepts: z.array(z.strictObject({ id: text, concept: text, objective: text })).min(1),
  }),
  narrativeContext: z.strictObject({
    title: text,
    description: text,
    mappings: z.array(z.strictObject({ academicConcept: text, narrativeElement: text })).min(1),
    limitations: z.array(text),
  }),
  questions: z.array(questionSchema).min(1),
});

export const RUBRIC_VERSION = 'D11.5-v1';

const questionCriterion = z.enum([
  'academicFidelity', 'conceptualAlignment', 'reflection', 'clarity', 'uniqueCorrectAnswer',
  'distractorQuality', 'indirectness', 'narrativeConsistency',
]);
const feedbackCriterion = z.enum([
  'relevance', 'academicFidelity', 'indirectness', 'usefulness', 'clarity', 'diagnosticPrudence',
]);
const globalCriterion = z.enum(['coverage', 'progression', 'coherence']);
const binaryCheck = z.union([z.literal(0), z.literal(1)]);

const targetSchema = z.discriminatedUnion('scope', [
  z.strictObject({ scope: z.literal('QUESTION'), questionId: text }),
  z.strictObject({ scope: z.literal('FEEDBACK'), questionId: text, optionId: text }),
]);

const issueDetails = { reason: text, correctionInstruction: text };
const issueSchema = z.discriminatedUnion('scope', [
  z.strictObject({ ...issueDetails, scope: z.literal('QUESTION'), questionId: text, criterion: questionCriterion }),
  z.strictObject({
    ...issueDetails, scope: z.literal('FEEDBACK'), questionId: text, optionId: text, criterion: feedbackCriterion,
  }),
  z.strictObject({
    ...issueDetails, scope: z.literal('GLOBAL'), criterion: globalCriterion,
    targets: z.array(targetSchema).min(1).optional(),
  }),
]);

export const evaluationResultSchema = z.strictObject({
  rubricVersion: z.literal(RUBRIC_VERSION),
  questionChecks: z.array(z.strictObject({
    questionId: text,
    criteria: z.record(questionCriterion, binaryCheck),
  })).min(1),
  feedbackChecks: z.array(z.strictObject({
    questionId: text,
    optionId: text,
    criteria: z.record(feedbackCriterion, binaryCheck),
  })).min(1),
  globalChecks: z.record(globalCriterion, binaryCheck),
  issues: z.array(issueSchema),
  suggestions: z.array(text),
});

const feedbackReplacementSchema = z.strictObject({ questionId: text, optionId: text, feedback: text });

export const fallbackReplacementsSchema = z.array(feedbackReplacementSchema).min(1);

export const targetedCorrectionOutputSchema = z.strictObject({
  feedbackReplacements: z.array(feedbackReplacementSchema),
  questionReplacements: z.array(questionSchema),
}).refine(({ feedbackReplacements, questionReplacements }) =>
  feedbackReplacements.length + questionReplacements.length > 0);

export type LearningPathInput = z.infer<typeof learningPathInputSchema>;
export type LearningPathCandidate = z.infer<typeof learningPathCandidateSchema>;
export type EvaluationResult = z.infer<typeof evaluationResultSchema>;
export type EvaluationIssue = z.infer<typeof issueSchema>;
export type FeedbackIssue = Extract<EvaluationIssue, { scope: 'FEEDBACK' }>;
export type CorrectionTarget = z.infer<typeof targetSchema>;
export type TargetedCorrectionOutput = z.infer<typeof targetedCorrectionOutputSchema>;
export type FallbackReplacements = z.infer<typeof fallbackReplacementsSchema>;

export type CorrectionEvidence = { issues: EvaluationIssue[] } | { diagnostics: string[] };
export type CorrectionPlan =
  | { mode: 'TARGETED'; authorizedTargets: [CorrectionTarget, ...CorrectionTarget[]] }
  | { mode: 'FULL_REGENERATION' };

export type CorrectionInput =
  | (CorrectionPlan & CorrectionEvidence & { learningPathInput: LearningPathInput; candidate: LearningPathCandidate })
  | { mode: 'FULL_REGENERATION'; cause: 'INVALID_OUTPUT'; learningPathInput: LearningPathInput };

export type CorrectionOutput = LearningPathCandidate | TargetedCorrectionOutput;

export type PreparationErrorCode =
  | 'NOT_CONFIGURED'
  | 'INVALID_INPUT'
  | 'INVALID_CANDIDATE'
  | 'INVALID_REPORT'
  | 'INVALID_CORRECTION'
  | 'PERSISTENT_DEFECTS'
  | 'FALLBACK_REJECTED'
  | 'BUDGET_EXHAUSTED'
  | 'LLM_FAILURE'
  | 'ORCHESTRATION_FAILURE';

export type PreparationResult =
  | { status: 'APPROVED'; learningPath: LearningPathCandidate; fallbackTargets: CorrectionTarget[] }
  | { status: 'ERROR'; error: { code: PreparationErrorCode; llmCode?: LlmErrorCode } };
