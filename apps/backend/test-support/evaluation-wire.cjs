const { EVALUATION_REPORT_VERSION } = require('../dist/tutoring/graphs/learning-path/learning-path.contracts.js');
const { EVALUATOR_OUTPUT_VERSION } = require('../dist/tutoring/agents/evaluator/evaluator.output.js');

function requestedScope(request) {
  const json = /<evaluation_scope_json>(.*?)<\/evaluation_scope_json>/s.exec(request.messages[1].content)[1];
  return JSON.parse(json.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&'));
}

function compactReport(report, scope) {
  if (!report?.questionChecks || report.formatVersion) return report;
  const { suggestions: _suggestions, questionChecks, feedbackChecks, issues, ...fields } = report;
  const include = check => scope.mode === 'FULL' || scope.questionIds.includes(check.questionId);
  const toVerdict = ({ criteria, ...identity }) => ({
    ...identity, verdict: Object.values(criteria).includes(0) ? 0 : 1,
  });
  return {
    ...fields, formatVersion: EVALUATION_REPORT_VERSION, scope,
    questionChecks: questionChecks.filter(include).map(toVerdict),
    feedbackChecks: feedbackChecks.filter(include).map(toVerdict),
    issues: issues.filter(issue => issue.scope === 'GLOBAL' || include(issue)),
  };
}

function evaluatorWire(report, scope) {
  const compact = compactReport(report, scope);
  if (!compact?.questionChecks || compact.formatVersion !== EVALUATION_REPORT_VERSION) return compact;
  return {
    formatVersion: EVALUATOR_OUTPUT_VERSION,
    rubricVersion: compact.rubricVersion, scope: compact.scope,
    evaluatedQuestionIds: compact.questionChecks.map(({ questionId }) => questionId),
    evaluatedDistractors: compact.feedbackChecks.map(({ questionId, optionId }) => ({ questionId, optionId })),
    evaluatedGlobalCriteria: Object.keys(compact.globalChecks),
    issues: compact.issues,
  };
}

module.exports = { requestedScope, compactReport, evaluatorWire };
