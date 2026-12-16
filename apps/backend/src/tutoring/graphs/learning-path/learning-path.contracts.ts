import { z } from 'zod';
import type { LlmErrorCode } from '../../../llm/llm-error';
import type { LlmBudget } from '../../../llm/llm-budget';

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
  predefinedNarrative: z.strictObject({ title: text, description: text }).optional(),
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

export const QUESTION_CRITERIA = [
  'academicFidelity',
  'conceptualAlignment',
  'reflection',
  'clarity',
  'uniqueCorrectAnswer',
  'distractorQuality',
  'indirectness',
  'narrativeConsistency',
] as const;

export const FEEDBACK_CRITERIA = [
  'relevance',
  'academicFidelity',
  'indirectness',
  'usefulness',
  'clarity',
  'diagnosticPrudence',
] as const;

export const GLOBAL_CRITERIA = ['coverage', 'progression', 'coherence'] as const;

const questionCriterion = z.enum(QUESTION_CRITERIA);
const feedbackCriterion = z.enum(FEEDBACK_CRITERIA);
const globalCriterion = z.enum(GLOBAL_CRITERIA);
const binaryCheck = z.literal([0, 1]);

export const questionCriteriaSchema = z.strictObject({
  academicFidelity: binaryCheck,
  conceptualAlignment: binaryCheck,
  reflection: binaryCheck,
  clarity: binaryCheck,
  uniqueCorrectAnswer: binaryCheck,
  distractorQuality: binaryCheck,
  indirectness: binaryCheck,
  narrativeConsistency: binaryCheck,
});

export const feedbackCriteriaSchema = z.strictObject({
  relevance: binaryCheck,
  academicFidelity: binaryCheck,
  indirectness: binaryCheck,
  usefulness: binaryCheck,
  clarity: binaryCheck,
  diagnosticPrudence: binaryCheck,
});

export const globalCriteriaSchema = z.strictObject({
  coverage: binaryCheck,
  progression: binaryCheck,
  coherence: binaryCheck,
});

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

export const evaluationInputSchema = z.strictObject({
  learningPathInput: learningPathInputSchema,
  candidate: learningPathCandidateSchema,
});

export const evaluationResultSchema = z.strictObject({
  rubricVersion: z.literal(RUBRIC_VERSION),
  questionChecks: z.array(z.strictObject({
    questionId: text,
    criteria: questionCriteriaSchema,
  })).min(1),
  feedbackChecks: z.array(z.strictObject({
    questionId: text,
    optionId: text,
    criteria: feedbackCriteriaSchema,
  })).min(1),
  globalChecks: globalCriteriaSchema,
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
export type EvaluationInput = z.infer<typeof evaluationInputSchema>;
export type QuestionCriterion = (typeof QUESTION_CRITERIA)[number];
export type FeedbackCriterion = (typeof FEEDBACK_CRITERIA)[number];
export type GlobalCriterion = (typeof GLOBAL_CRITERIA)[number];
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
  | {
    status: 'EXPERIMENTAL';
    learningPath: LearningPathCandidate;
    generation: LlmBudget['lastSuccessfulOutput'];
    metrics: ReturnType<LlmBudget['snapshot']>;
  }
  | { status: 'ERROR'; error: { code: PreparationErrorCode; llmCode?: LlmErrorCode } };
