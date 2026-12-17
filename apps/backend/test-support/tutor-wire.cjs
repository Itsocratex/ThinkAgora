function tutorQuestion({ options, correctOptionId, ...question }) {
  if (!Array.isArray(options)) return { ...question, options };
  return {
    ...question,
    correctOption: options.find(option => option.id === correctOptionId),
    distractors: options.filter(option => option.id !== correctOptionId),
  };
}

function tutorWire(output, fixedNarrative = false) {
  if (!output || typeof output !== 'object') return output;
  const wire = structuredClone(output);
  if (Array.isArray(wire.questionReplacements)) {
    wire.questionReplacements = wire.questionReplacements.map(tutorQuestion);
  }
  if (Array.isArray(wire.questions)) {
    wire.questions = wire.questions.map(tutorQuestion);
    if (fixedNarrative) delete wire.narrativeContext;
  }
  return wire;
}

module.exports = { tutorWire };
