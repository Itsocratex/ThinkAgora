import type {
  CorrectionInput,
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

function inputXml(input: LearningPathInput): string {
  const sources = input.academicContext.sources.map(({ sourceId, content }) =>
    `<document><source_id>${escapeXml(sourceId)}</source_id><document_content>${escapeXml(content)}</document_content></document>`).join('\n');
  const predefinedNarrative = input.predefinedNarrative;
  const scenario = predefinedNarrative ? `
<predefined_narrative>
<title>${escapeXml(predefinedNarrative.title)}</title>
<description>${escapeXml(predefinedNarrative.description)}</description>
<requirement>Usa este escenario obligatorio y conserva literalmente su título y descripción. Genera preguntas y correspondencias conceptuales coherentes con la situación. Prioriza comprender cómo se guardan, consultan y actualizan los datos sin convertir el recorrido en ejercicios aritméticos.</requirement>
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
  const { learningPathInput, mode, ...context } = input;
  return `${inputXml(learningPathInput)}
<datos_de_correccion>
<modo>${escapeXml(mode)}</modo>
<detalle_json>${escapeXml(JSON.stringify(context))}</detalle_json>
</datos_de_correccion>`;
}
