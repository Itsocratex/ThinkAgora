import { z } from 'zod';
import { EVALUATION_REPORT_VERSION, evaluationResultSchema, GLOBAL_CRITERIA } from '../../graphs/learning-path/learning-path.contracts';
import type { EvaluationResult, EvaluationScope, LearningPathCandidate } from '../../graphs/learning-path/learning-path.contracts';
import { findEvaluationReportViolations } from '../../validators/evaluation-report.validator';

export const EVALUATOR_OUTPUT_VERSION = 'EvaluationReport-v3';

const reportFields = evaluationResultSchema.shape;
export const evaluatorOutputSchema = evaluationResultSchema.pick({ rubricVersion: true, scope: true, issues: true }).extend({
  formatVersion: z.literal(EVALUATOR_OUTPUT_VERSION),
  evaluatedQuestionIds: reportFields.scope.shape.questionIds,
  evaluatedDistractors: z.array(reportFields.feedbackChecks.element.omit({ verdict: true })).min(1),
  evaluatedGlobalCriteria: z.array(z.enum(GLOBAL_CRITERIA)),
});

export function deriveEvaluationResult(report: z.infer<typeof evaluatorOutputSchema>): EvaluationResult {
  const failedQuestions = new Set<string>();
  const failedDistractors = new Set<string>();
  const failedGlobal = new Set<string>();
  const pair = (questionId: string, optionId: string) => JSON.stringify([questionId, optionId]);
  for (const issue of report.issues) {
    if (issue.scope === 'QUESTION') failedQuestions.add(issue.questionId);
    else if (issue.scope === 'FEEDBACK') failedDistractors.add(pair(issue.questionId, issue.optionId));
    else failedGlobal.add(issue.criterion);
  }
  return {
    formatVersion: EVALUATION_REPORT_VERSION,
    rubricVersion: report.rubricVersion,
    scope: report.scope,
    questionChecks: report.evaluatedQuestionIds.map(questionId => ({
      questionId, verdict: failedQuestions.has(questionId) ? 0 : 1,
    })),
    feedbackChecks: report.evaluatedDistractors.map(({ questionId, optionId }) => ({
      questionId, optionId, verdict: failedDistractors.has(pair(questionId, optionId)) ? 0 : 1,
    })),
    globalChecks: {
      coverage: failedGlobal.has('coverage') ? 0 : 1,
      progression: failedGlobal.has('progression') ? 0 : 1,
      coherence: failedGlobal.has('coherence') ? 0 : 1,
    },
    issues: report.issues,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Strips `targets: null` exclusively on GLOBAL issues without mutating the provider response.
 * Leaves `targets: []` untouched so Zod rejects empty target arrays, and never alters QUESTION or FEEDBACK issues.
 */
export function normalizeEvaluationOutput(output: unknown): unknown {
  if (!isRecord(output) || !Array.isArray(output.issues)) return output;

  return {
    ...output,
    issues: output.issues.map((issue) => {
      if (!isRecord(issue) || issue.scope !== 'GLOBAL' || issue.targets !== null) {
        return issue;
      }
      const normalized = { ...issue };
      delete normalized.targets;
      return normalized;
    }),
  };
}

export function evaluatorOutputFor(candidate: LearningPathCandidate, scope: EvaluationScope) {
  const schema = evaluatorOutputSchema.superRefine((report, context) => {
    const reject = (path: (string | number)[], message: string) =>
      context.addIssue({ code: 'custom', path, message, params: { reportCrossCheck: true } });
    if (report.evaluatedGlobalCriteria.length !== GLOBAL_CRITERIA.length
      || new Set(report.evaluatedGlobalCriteria).size !== GLOBAL_CRITERIA.length) {
      reject(['evaluatedGlobalCriteria'], 'Declare each global criterion exactly once.');
    }
    for (const { path, message } of findEvaluationReportViolations(candidate, deriveEvaluationResult(report), scope)) {
      const [field, index] = path;
      if (field === 'questionChecks') reject(index === undefined ? ['evaluatedQuestionIds'] : ['evaluatedQuestionIds', index], message);
      else if (field === 'feedbackChecks') reject(['evaluatedDistractors', ...path.slice(1)], message);
      else reject(path, message);
    }
  });
  return {
    schema,
    normalizeOutput: normalizeEvaluationOutput,
  };
}
