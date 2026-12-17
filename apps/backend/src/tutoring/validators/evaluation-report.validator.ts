import { evaluationResultSchema } from '../graphs/learning-path/learning-path.contracts';
import type {
  EvaluationIssue, EvaluationResult, EvaluationScope, LearningPathCandidate, LearningPathInput,
} from '../graphs/learning-path/learning-path.contracts';

export interface EvaluationReportViolation {
  path: (string | number)[];
  message: string;
}

export function fullEvaluationScope(candidate: LearningPathCandidate, candidateRevision = 1): EvaluationScope {
  return { mode: 'FULL', candidateRevision, questionIds: candidate.questions.map(question => question.id) };
}

const pairKey = (questionId: string, optionId: string) => JSON.stringify([questionId, optionId]);

function issueKey(issue: EvaluationIssue): string {
  if (issue.scope === 'QUESTION') return JSON.stringify([issue.scope, issue.questionId, issue.criterion]);
  if (issue.scope === 'FEEDBACK') return JSON.stringify([issue.scope, issue.questionId, issue.optionId, issue.criterion]);
  return JSON.stringify([issue.scope, issue.criterion]);
}

export function findEvaluationReportViolations(
  candidate: LearningPathCandidate, report: EvaluationResult, scope = fullEvaluationScope(candidate),
): EvaluationReportViolation[] {
  const violations: EvaluationReportViolation[] = [];
  const reject = (path: (string | number)[], message: string) => violations.push({ path, message });
  const sameIds = (actual: string[], expected: string[]) =>
    actual.length === expected.length && new Set(actual).size === actual.length
    && actual.every(id => expected.includes(id));

  const questions = new Set(candidate.questions.map(question => question.id));
  const expectedQuestions = new Set(scope.questionIds);
  if (questions.size !== candidate.questions.length || !scope.questionIds.length
    || expectedQuestions.size !== scope.questionIds.length
    || scope.questionIds.some(id => !questions.has(id))
    || (scope.mode === 'FULL' && expectedQuestions.size !== questions.size)
    || (scope.mode === 'LOCAL' && expectedQuestions.size >= questions.size)
    || report.scope.mode !== scope.mode || report.scope.candidateRevision !== scope.candidateRevision
    || !sameIds(report.scope.questionIds, scope.questionIds)) {
    reject(['scope'], 'Evaluation scope or revision does not match the request.');
  }

  const allDistractors = new Set<string>();
  const expectedDistractors = new Set<string>();
  for (const question of candidate.questions) {
    const optionIds = new Set(question.options.map(option => option.id));
    if (optionIds.size !== question.options.length || !optionIds.delete(question.correctOptionId) || !optionIds.size) {
      reject(['feedbackChecks'], 'A candidate question does not define one correct option and valid distractors.');
      continue;
    }
    for (const optionId of optionIds) {
      const key = pairKey(question.id, optionId);
      allDistractors.add(key);
      if (expectedQuestions.has(question.id)) expectedDistractors.add(key);
    }
  }

  const issueKeys = new Set<string>();
  const failedQuestions = new Set<string>();
  const failedFeedback = new Set<string>();
  const failedGlobal = new Set<string>();
  report.issues.forEach((issue, index) => {
    const key = issueKey(issue);
    if (issueKeys.has(key)) reject(['issues', index], 'Duplicate blocking finding.');
    issueKeys.add(key);
    if (issue.scope === 'QUESTION') {
      if (!expectedQuestions.has(issue.questionId)) reject(['issues', index], 'Question finding outside evaluated scope.');
      failedQuestions.add(issue.questionId);
    } else if (issue.scope === 'FEEDBACK') {
      const pair = pairKey(issue.questionId, issue.optionId);
      if (!expectedDistractors.has(pair)) reject(['issues', index], 'Feedback finding outside evaluated scope.');
      failedFeedback.add(pair);
    } else {
      failedGlobal.add(issue.criterion);
      const targets = new Set<string>();
      issue.targets?.forEach((target, targetIndex) => {
        const targetKey = target.scope === 'QUESTION' ? target.questionId : pairKey(target.questionId, target.optionId);
        const identity = JSON.stringify([target.scope, targetKey]);
        const valid = target.scope === 'QUESTION' ? questions.has(targetKey) : allDistractors.has(targetKey);
        if (!valid || targets.has(identity)) reject(['issues', index, 'targets', targetIndex], 'Invalid or duplicate global target.');
        targets.add(identity);
      });
    }
  });

  const checkVerdicts = <T extends { verdict: 0 | 1 }>(
    name: string, checks: T[], keyOf: (check: T) => string, expected: Set<string>, failures: Set<string>,
  ) => {
    const seen = new Set<string>();
    for (const [index, check] of checks.entries()) {
      const key = keyOf(check);
      if (!expected.has(key) || seen.has(key)) reject([name, index], 'Unknown or duplicate verdict.');
      if ((check.verdict === 0) !== failures.has(key)) reject([name, index, 'verdict'], 'Verdict and findings disagree.');
      seen.add(key);
    }
    if ([...expected].some(key => !seen.has(key))) reject([name], 'Missing verdict in requested scope.');
  };
  checkVerdicts('questionChecks', report.questionChecks, check => check.questionId, expectedQuestions, failedQuestions);
  checkVerdicts('feedbackChecks', report.feedbackChecks, check => pairKey(check.questionId, check.optionId),
    expectedDistractors, failedFeedback);
  for (const [criterion, verdict] of Object.entries(report.globalChecks)) {
    if ((verdict === 0) !== failedGlobal.has(criterion)) reject(['globalChecks', criterion], 'Global verdict and findings disagree.');
  }
  return violations;
}

export function validateEvaluationReport(
  _input: LearningPathInput, candidate: LearningPathCandidate, report: EvaluationResult, scope?: EvaluationScope,
): boolean {
  const parsed = evaluationResultSchema.safeParse(report);
  return parsed.success && findEvaluationReportViolations(candidate, parsed.data, scope).length === 0;
}

export function evaluationReportSchemaFor(candidate: LearningPathCandidate, scope: EvaluationScope) {
  return evaluationResultSchema.superRefine((report, context) => {
    for (const violation of findEvaluationReportViolations(candidate, report, scope)) {
      context.addIssue({
        code: 'custom', path: violation.path, message: violation.message, params: { reportCrossCheck: true },
      });
    }
  });
}
