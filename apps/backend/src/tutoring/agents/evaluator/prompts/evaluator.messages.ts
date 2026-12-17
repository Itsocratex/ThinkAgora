import { RUBRIC_VERSION } from '../../../graphs/learning-path/learning-path.contracts';
import type {
  LearningPathCandidate,
  LearningPathInput,
  EvaluationScope,
} from '../../../graphs/learning-path/learning-path.contracts';

function escapeXmlText(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function escapeXml(value: string): string {
  return escapeXmlText(value).replaceAll('"', '&quot;').replaceAll("'", '&apos;');
}

export function evaluationMessage(
  input: LearningPathInput,
  candidate: LearningPathCandidate,
  scope: EvaluationScope,
): string {
  const scopedCandidate = scope.mode === 'FULL' ? candidate : {
    ...candidate,
    questions: candidate.questions.filter(question => scope.questionIds.includes(question.id)),
    questionSequence: candidate.questions.map(({ id }) => id),
    unchangedQuestions: candidate.questions.filter(question => !scope.questionIds.includes(question.id))
      .map(({ id, conceptIds, sourceIds, statement, options, correctOptionId }) => ({
        id, conceptIds, sourceIds, statement: statement.slice(0, 240),
        correctAnswer: options.find(option => option.id === correctOptionId)?.text.slice(0, 160),
      })),
  };
  const sources = input.academicContext.sources
    .map(({ sourceId, content }) =>
      `<document><source_id>${escapeXml(sourceId)}</source_id><document_content>${escapeXml(content)}</document_content></document>`)
    .join('\n');

  return `<rubric_version>${escapeXml(RUBRIC_VERSION)}</rubric_version>
<learning_context>
<subject>${escapeXml(input.subject)}</subject>
<topic>${escapeXml(input.topic)}</topic>
<phase>${escapeXml(input.phase)}</phase>
<learning_objective>${escapeXml(input.learningObjective)}</learning_objective>
</learning_context>
<generation_config>
<narrative_theme>${escapeXml(input.narrativeTheme)}</narrative_theme>
<narrative_origin>${input.predefinedNarrative ? 'PREDEFINED' : 'GENERATED'}</narrative_origin>
<question_count>${input.questionCount}</question_count>
<options_per_question>${input.optionsPerQuestion}</options_per_question>
</generation_config>
<academic_sources>
${sources}
</academic_sources>
<evaluation_scope_json>${escapeXmlText(JSON.stringify(scope))}</evaluation_scope_json>
<learning_path_candidate_json>
${escapeXmlText(JSON.stringify(scopedCandidate))}
</learning_path_candidate_json>`;
}
