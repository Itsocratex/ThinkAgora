import type {
  CorrectionInput,
  LearningPathInput,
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

function inputXml(input: LearningPathInput): string {
  const sources = input.academicContext.sources.map(({ sourceId, content }) =>
    `<document><source_id>${escapeXml(sourceId)}</source_id><document_content>${escapeXml(content)}</document_content></document>`).join('\n');
  const predefinedNarrative = input.predefinedNarrative;
  const scenario = predefinedNarrative ? `
<predefined_narrative>
<title>${escapeXml(predefinedNarrative.title)}</title>
<description>${escapeXml(predefinedNarrative.description)}</description>
<requirement>Usa este escenario obligatorio como contexto de las preguntas. El Backend lo incorpora al recorrido. Omite narrativeContext en la salida.</requirement>
</predefined_narrative>` : '';
  return `<learning_context>
<subject>${escapeXml(input.subject)}</subject>
<topic>${escapeXml(input.topic)}</topic>
<phase>${escapeXml(input.phase)}</phase>
<learning_objective>${escapeXml(input.learningObjective)}</learning_objective>
</learning_context>
<generation_config>
<narrative_theme>${escapeXml(input.narrativeTheme)}</narrative_theme>${scenario}
<question_count>${input.questionCount}</question_count>
<options_per_question>${input.optionsPerQuestion}</options_per_question>
</generation_config>
<academic_sources>
${sources}
</academic_sources>`;
}

export function generationMessage(input: LearningPathInput): string {
  return inputXml(input);
}

export function correctionMessage(input: CorrectionInput): string {
  const { learningPathInput, mode } = input;
  const detail = input.mode === 'TARGETED' ? {
    authorizedQuestionIds: input.authorizedQuestionIds,
    ...('issues' in input ? { issues: input.issues } : { diagnostics: input.diagnostics }),
    conceptualPlan: input.candidate.conceptualPlan,
    ...(!learningPathInput.predefinedNarrative ? { narrativeContext: input.candidate.narrativeContext } : {}),
    questions: input.candidate.questions.filter(question => input.authorizedQuestionIds.includes(question.id)),
  } : 'cause' in input ? { cause: input.cause }
    : 'issues' in input ? { issues: input.issues } : { diagnostics: input.diagnostics };
  return `${inputXml(learningPathInput)}
<datos_de_correccion>
<modo>${escapeXml(mode)}</modo>
<detalle_json>${escapeXmlText(JSON.stringify(detail))}</detalle_json>
</datos_de_correccion>`;
}
