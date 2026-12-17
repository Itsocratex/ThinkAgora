import { createHash } from 'node:crypto';
import { fullEvaluationScope } from '../../validators/evaluation-report.validator';
import type { EvaluationResult, EvaluationScope, LearningPathCandidate } from './learning-path.contracts';

function hash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function inspectTargetedRevision(
  before: LearningPathCandidate, after: LearningPathCandidate, authorizedQuestionIds: string[],
) {
  if (hash(before.conceptualPlan) !== hash(after.conceptualPlan)
    || hash(before.narrativeContext) !== hash(after.narrativeContext)
    || before.questions.length !== after.questions.length) return null;

  const authorized = new Set(authorizedQuestionIds);
  const modifiedQuestionIds: string[] = [];
  const questionHashes = [];
  for (const [position, original] of before.questions.entries()) {
    const replacement = after.questions[position];
    if (original.id !== replacement.id || original.options.length !== replacement.options.length
      || hash([...original.conceptIds].sort()) !== hash([...replacement.conceptIds].sort())
      || hash([...original.sourceIds].sort()) !== hash([...replacement.sourceIds].sort())) return null;
    const beforeHash = hash(original);
    const afterHash = hash(replacement);
    if (beforeHash !== afterHash) {
      if (!authorized.has(original.id)) return null;
      modifiedQuestionIds.push(original.id);
    }
    questionHashes.push({ questionId: original.id, before: beforeHash, after: afterHash });
  }
  return { modifiedQuestionIds, questionHashes };
}

export function consolidateEvaluation(
  candidate: LearningPathCandidate, previous: EvaluationResult, current: EvaluationResult,
): EvaluationResult {
  const changed = new Set(current.scope.questionIds);
  return {
    ...current,
    scope: fullEvaluationScope(candidate, current.scope.candidateRevision),
    questionChecks: [...previous.questionChecks.filter(({ questionId }) => !changed.has(questionId)), ...current.questionChecks],
    feedbackChecks: [...previous.feedbackChecks.filter(({ questionId }) => !changed.has(questionId)), ...current.feedbackChecks],
    issues: [
      ...previous.issues.filter(issue => issue.scope !== 'GLOBAL' && !changed.has(issue.questionId)),
      ...current.issues,
    ],
  };
}

export function evaluationProvenance(report: EvaluationResult, scope: EvaluationScope, previousRevision?: number) {
  const evaluated = new Set(scope.questionIds);
  return {
    candidateRevision: scope.candidateRevision,
    globalRevision: scope.candidateRevision,
    questions: report.questionChecks.map(({ questionId, verdict }) => ({
      questionId,
      verdict,
      feedback: report.feedbackChecks.filter(check => check.questionId === questionId)
        .map(({ optionId, verdict }) => ({ optionId, verdict })),
      revision: evaluated.has(questionId) ? scope.candidateRevision : previousRevision,
    })),
  };
}
