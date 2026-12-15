import {
  FEEDBACK_CRITERIA,
  GLOBAL_CRITERIA,
  QUESTION_CRITERIA,
  RUBRIC_VERSION,
  evaluationResultSchema,
} from '../graphs/learning-path/learning-path.contracts';
import type {
  EvaluationIssue,
  EvaluationResult,
  LearningPathCandidate,
  LearningPathInput,
} from '../graphs/learning-path/learning-path.contracts';

export interface EvaluationReportViolation {
  path: (string | number)[];
  message: string;
}

const pairKey = (questionId: string, optionId: string) => JSON.stringify([questionId, optionId]);

function issueKey(issue: EvaluationIssue): string {
  if (issue.scope === 'QUESTION') return JSON.stringify(['QUESTION', issue.questionId, issue.criterion]);
  if (issue.scope === 'FEEDBACK') {
    return JSON.stringify(['FEEDBACK', issue.questionId, issue.optionId, issue.criterion]);
  }
  return JSON.stringify(['GLOBAL', issue.criterion]);
}

export function findEvaluationReportViolations(
  candidate: LearningPathCandidate,
  report: EvaluationResult,
): EvaluationReportViolation[] {
  const violations: EvaluationReportViolation[] = [];
  if (report.rubricVersion !== RUBRIC_VERSION) {
    violations.push({ path: ['rubricVersion'], message: `Expected rubric version ${RUBRIC_VERSION}.` });
  }

  const expectedQuestionIds = new Set<string>();
  const expectedDistractors = new Set<string>();
  const correctOptions = new Set<string>();

  if (candidate.questions.length === 0) {
    violations.push({ path: ['questionChecks'], message: 'Candidate has no questions to evaluate.' });
    return violations;
  }

  for (const question of candidate.questions) {
    if (expectedQuestionIds.has(question.id)) {
      violations.push({ path: ['questionChecks'], message: `Candidate contains duplicate questionId ${question.id}.` });
      return violations;
    }
    expectedQuestionIds.add(question.id);

    const seenOptionIds = new Set<string>();
    let correctCount = 0;
    let distractorCount = 0;
    for (const option of question.options) {
      if (seenOptionIds.has(option.id)) {
        violations.push({
          path: ['feedbackChecks'],
          message: `Candidate question ${question.id} contains duplicate optionId ${option.id}.`,
        });
        return violations;
      }
      seenOptionIds.add(option.id);
      const key = pairKey(question.id, option.id);
      if (option.id === question.correctOptionId) {
        correctCount++;
        correctOptions.add(key);
      } else {
        distractorCount++;
        expectedDistractors.add(key);
      }
    }
    if (correctCount !== 1 || distractorCount === 0) {
      violations.push({
        path: ['feedbackChecks'],
        message: `Candidate question ${question.id} does not define one correct option and at least one distractor.`,
      });
      return violations;
    }
  }

  const expectedIssueKeys = new Set<string>();
  const seenQuestionIds = new Set<string>();

  report.questionChecks.forEach((check, index) => {
    if (!expectedQuestionIds.has(check.questionId)) {
      violations.push({
        path: ['questionChecks', index, 'questionId'],
        message: `Unknown questionId ${check.questionId}.`,
      });
      return;
    }
    if (seenQuestionIds.has(check.questionId)) {
      violations.push({
        path: ['questionChecks', index, 'questionId'],
        message: `Duplicate questionCheck for ${check.questionId}.`,
      });
      return;
    }
    seenQuestionIds.add(check.questionId);
    for (const criterion of QUESTION_CRITERIA) {
      if (check.criteria[criterion] === 0) {
        expectedIssueKeys.add(JSON.stringify(['QUESTION', check.questionId, criterion]));
      }
    }
  });

  for (const questionId of expectedQuestionIds) {
    if (!seenQuestionIds.has(questionId)) {
      violations.push({ path: ['questionChecks'], message: `Missing questionCheck for ${questionId}.` });
    }
  }

  const seenFeedbackKeys = new Set<string>();
  report.feedbackChecks.forEach((check, index) => {
    const key = pairKey(check.questionId, check.optionId);
    if (correctOptions.has(key)) {
      violations.push({
        path: ['feedbackChecks', index],
        message: `feedbackCheck must not evaluate correct option ${check.questionId}/${check.optionId}.`,
      });
      return;
    }
    if (!expectedDistractors.has(key)) {
      violations.push({
        path: ['feedbackChecks', index],
        message: `Unknown distractor reference ${check.questionId}/${check.optionId}.`,
      });
      return;
    }
    if (seenFeedbackKeys.has(key)) {
      violations.push({
        path: ['feedbackChecks', index],
        message: `Duplicate feedbackCheck for ${check.questionId}/${check.optionId}.`,
      });
      return;
    }
    seenFeedbackKeys.add(key);
    for (const criterion of FEEDBACK_CRITERIA) {
      if (check.criteria[criterion] === 0) {
        expectedIssueKeys.add(JSON.stringify(['FEEDBACK', check.questionId, check.optionId, criterion]));
      }
    }
  });

  for (const key of expectedDistractors) {
    if (!seenFeedbackKeys.has(key)) {
      violations.push({ path: ['feedbackChecks'], message: `Missing feedbackCheck for distractor ${key}.` });
    }
  }

  for (const criterion of GLOBAL_CRITERIA) {
    if (report.globalChecks[criterion] === 0) {
      expectedIssueKeys.add(JSON.stringify(['GLOBAL', criterion]));
    }
  }

  const seenIssueKeys = new Set<string>();
  report.issues.forEach((issue, index) => {
    const key = issueKey(issue);
    if (seenIssueKeys.has(key)) {
      violations.push({ path: ['issues', index], message: `Duplicate issue for ${key}.` });
      return;
    }
    seenIssueKeys.add(key);
    if (!expectedIssueKeys.has(key)) {
      violations.push({
        path: ['issues', index],
        message: `Issue ${key} does not correspond to a failing (0) criterion.`,
      });
    }

    if (issue.scope === 'GLOBAL' && issue.targets !== undefined) {
      const seenTargets = new Set<string>();
      issue.targets.forEach((target, targetIndex) => {
        if (target.scope === 'QUESTION') {
          const targetKey = JSON.stringify(['QUESTION', target.questionId]);
          if (!expectedQuestionIds.has(target.questionId)) {
            violations.push({
              path: ['issues', index, 'targets', targetIndex],
              message: `Unknown global target questionId ${target.questionId}.`,
            });
          } else if (seenTargets.has(targetKey)) {
            violations.push({
              path: ['issues', index, 'targets', targetIndex],
              message: `Duplicate global target for question ${target.questionId}.`,
            });
          } else {
            seenTargets.add(targetKey);
          }
          return;
        }

        const keyPair = pairKey(target.questionId, target.optionId);
        const targetKey = JSON.stringify(['FEEDBACK', target.questionId, target.optionId]);
        if (correctOptions.has(keyPair)) {
          violations.push({
            path: ['issues', index, 'targets', targetIndex],
            message: `Global target must not reference correct option ${target.questionId}/${target.optionId}.`,
          });
        } else if (!expectedDistractors.has(keyPair)) {
          violations.push({
            path: ['issues', index, 'targets', targetIndex],
            message: `Unknown global target distractor ${target.questionId}/${target.optionId}.`,
          });
        } else if (seenTargets.has(targetKey)) {
          violations.push({
            path: ['issues', index, 'targets', targetIndex],
            message: `Duplicate global target for distractor ${target.questionId}/${target.optionId}.`,
          });
        } else {
          seenTargets.add(targetKey);
        }
      });
    }
  });

  for (const key of expectedIssueKeys) {
    if (!seenIssueKeys.has(key)) {
      violations.push({ path: ['issues'], message: `Missing issue for failing (0) criterion ${key}.` });
    }
  }

  return violations;
}

export function validateEvaluationReport(
  _input: LearningPathInput,
  candidate: LearningPathCandidate,
  report: EvaluationResult,
): boolean {
  const parsed = evaluationResultSchema.safeParse(report);
  if (!parsed.success) return false;
  return findEvaluationReportViolations(candidate, parsed.data).length === 0;
}

export function evaluationReportSchemaFor(candidate: LearningPathCandidate) {
  return evaluationResultSchema.superRefine((report, context) => {
    for (const violation of findEvaluationReportViolations(candidate, report)) {
      context.addIssue({
        code: 'custom', path: violation.path, message: violation.message, params: { reportCrossCheck: true },
      });
    }
  });
}
