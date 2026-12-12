import { RUBRIC_VERSION } from '../../../graphs/learning-path/learning-path.contracts';
import type {
  LearningPathCandidate,
  LearningPathInput,
} from '../../../graphs/learning-path/learning-path.contracts';

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export function evaluationMessage(
  input: LearningPathInput,
  candidate: LearningPathCandidate,
): string {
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
<question_count>${input.questionCount}</question_count>
<options_per_question>${input.optionsPerQuestion}</options_per_question>
</generation_config>
<academic_sources>
${sources}
</academic_sources>
<learning_path_candidate_json>
${escapeXml(JSON.stringify(candidate))}
</learning_path_candidate_json>`;
}
