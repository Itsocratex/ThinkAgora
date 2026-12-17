const { RUBRIC_VERSION } = require('../dist/tutoring/graphs/learning-path/learning-path.contracts.js');

const mockEnv = {
  LLM_TUTOR_MODEL: 'claude-tutor-fixture',
  LLM_TUTOR_MAX_OUTPUT_TOKENS: '20',
  LLM_TUTOR_TIMEOUT_MS: '500',
  LLM_EVALUATOR_MODEL: 'claude-evaluator-fixture',
  LLM_EVALUATOR_MAX_OUTPUT_TOKENS: '20',
  LLM_EVALUATOR_TIMEOUT_MS: '500',
  LLM_EXECUTION_MAX_TOKENS: '1000',
};

function makeSixQuestionCandidate() {
  const optionIds = ['A', 'B', 'C', 'D'];
  return {
    conceptualPlan: {
      prioritizationRationale: 'Prioriza identificador, valor y reasignación de variables.',
      concepts: [{ id: 'c1', concept: 'Variable', objective: 'Comprender almacenamiento y reasignación' }],
    },
    narrativeContext: {
      title: 'El marcador del partido',
      description: 'Eres el encargado de registrar y actualizar los goles.',
      mappings: [{ academicConcept: 'Variable', narrativeElement: 'Casilla identificada del marcador' }],
      limitations: ['No cubre tipos de datos complejos.'],
    },
    questions: Array.from({ length: 6 }, (_, index) => ({
      id: `q_0${index + 1}`,
      conceptIds: ['c1'],
      statement: `Si el marcador cambia en el minuto ${(index + 1) * 10}, ¿qué ocurre con la variable?`,
      options: optionIds.map(optionId => (optionId === 'A'
        ? { id: optionId, text: `Actualiza el valor manteniendo el nombre (${index + 1}).` }
        : {
          id: optionId,
          text: `Distractor ${optionId} (${index + 1})`,
          possibleMisconception: `Confusión ${optionId}`,
          feedback: `¿Qué permanece en el marcador si eliges ${optionId}?`,
        })),
      correctOptionId: 'A',
      academicJustification: 'La reasignación cambia el valor conservando el identificador.',
      sourceIds: ['variables-001'],
    })),
  };
}

function makePassingReport(candidate) {
  return {
    rubricVersion: RUBRIC_VERSION,
    questionChecks: candidate.questions.map(question => ({
      questionId: question.id,
      criteria: {
        academicFidelity: 1,
        conceptualAlignment: 1,
        reflection: 1,
        clarity: 1,
        uniqueCorrectAnswer: 1,
        distractorQuality: 1,
        indirectness: 1,
        narrativeConsistency: 1,
      },
    })),
    feedbackChecks: candidate.questions.flatMap(question =>
      question.options
        .filter(option => option.id !== question.correctOptionId)
        .map(option => ({
          questionId: question.id,
          optionId: option.id,
          criteria: {
            relevance: 1,
            academicFidelity: 1,
            indirectness: 1,
            usefulness: 1,
            clarity: 1,
            diagnosticPrudence: 1,
          },
        }))),
    globalChecks: { coverage: 1, progression: 1, coherence: 1 },
    issues: [],
    suggestions: [],
  };
}

module.exports = { mockEnv, makeSixQuestionCandidate, makePassingReport };
