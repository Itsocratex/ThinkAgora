import type { EvaluationScope, LearningPathCandidate } from '../../graphs/learning-path/learning-path.contracts';
import { evaluationReportSchemaFor } from '../../validators/evaluation-report.validator';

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
  return {
    schema: evaluationReportSchemaFor(candidate, scope),
    normalizeOutput: normalizeEvaluationOutput,
  };
}
