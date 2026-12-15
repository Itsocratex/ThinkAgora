require('reflect-metadata');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { RUBRIC_VERSION } = require('../dist/tutoring/graphs/learning-path/learning-path.contracts.js');
const {
  DETERMINISTIC_FALLBACK_FEEDBACK,
  LearningPathValidator,
} = require('../dist/tutoring/validators/learning-path.validator.js');

const validator = new LearningPathValidator();

const input = {
  subject: 'Programación',
  topic: 'Variables',
  phase: 'FUNDAMENTALS',
  learningObjective: 'Comprender almacenamiento y reasignación de variables.',
  academicContext: {
    sources: [{ sourceId: 'v1', content: 'Una variable asocia un nombre a un valor reasignable.' }],
  },
  narrativeTheme: 'Fútbol',
  questionCount: 2,
  optionsPerQuestion: 3,
};

function makeCandidate() {
  return {
    conceptualPlan: {
      prioritizationRationale: 'Prioriza identificador y reasignación.',
      concepts: [{ id: 'c1', concept: 'Variable', objective: 'Distinguir nombre y valor' }],
    },
    narrativeContext: {
      title: 'Marcador del partido',
      description: 'El tablero actualiza los goles del partido.',
      mappings: [{ academicConcept: 'Variable', narrativeElement: 'Casilla del marcador' }],
      limitations: ['No representa tipos de datos.'],
    },
    questions: [
      {
        id: 'q1',
        conceptIds: ['c1'],
        statement: 'Si el marcador pasa de 1 a 2, ¿qué cambia?',
        options: [
          { id: 'A', text: 'El valor guardado.' },
          { id: 'B', text: 'El nombre de la casilla.', possibleMisconception: 'Confunde nombre y valor.', feedback: '¿Qué conserva su etiqueta?' },
          { id: 'C', text: 'El deporte.', possibleMisconception: 'Confunde contexto.', feedback: '¿Cambia el deporte o el número?' },
        ],
        correctOptionId: 'A',
        academicJustification: 'La reasignación cambia el valor.',
        sourceIds: ['v1'],
      },
      {
        id: 'q2',
        conceptIds: ['c1'],
        statement: '¿Qué ocurre con el valor anterior al reasignar?',
        options: [
          { id: 'A', text: 'Es reemplazado.' },
          { id: 'B', text: 'Se acumula.', possibleMisconception: 'Confunde con lista.', feedback: '¿Cuántos valores caben en la casilla?' },
          { id: 'C', text: 'Se borra la variable.', possibleMisconception: 'Confunde con borrar.', feedback: '¿Desaparece la casilla?' },
        ],
        correctOptionId: 'A',
        academicJustification: 'Solo se conserva el último valor.',
        sourceIds: ['v1'],
      },
    ],
  };
}

test('validateCandidate approves structurally valid candidates and rejects invariant violations', () => {
  const valid = makeCandidate();
  assert.deepEqual(validator.validateCandidate(input, valid), { valid: true });

  const cases = [
    ['wrong questionCount', (c) => { c.questions.pop(); }],
    ['wrong optionsPerQuestion', (c) => { c.questions[0].options.pop(); }],
    ['duplicate questionId', (c) => { c.questions[1].id = 'q1'; }],
    ['unknown conceptId', (c) => { c.questions[0].conceptIds = ['c99']; }],
    ['unknown sourceId', (c) => { c.questions[0].sourceIds = ['v99']; }],
    ['missing correctOptionId', (c) => { c.questions[0].correctOptionId = 'Z'; }],
    ['correct option has feedback', (c) => { c.questions[0].options[0].feedback = 'No permitido'; }],
    ['correct option has possibleMisconception', (c) => { c.questions[0].options[0].possibleMisconception = 'No permitido'; }],
    ['distractor missing feedback', (c) => { delete c.questions[0].options[1].feedback; }],
    ['distractor missing possibleMisconception', (c) => { delete c.questions[0].options[1].possibleMisconception; }],
  ];

  for (const [label, mutate] of cases) {
    const candidate = makeCandidate();
    mutate(candidate);
    const result = validator.validateCandidate(input, candidate);
    assert.equal(result.valid, false, label);
    assert.ok(result.diagnostics.length > 0, label);
  }
});

test('planCorrection plans FULL_REGENERATION for structural/unlocalized global defects and deduplicated TARGETED plans', () => {
  const candidate = makeCandidate();

  assert.deepEqual(
    validator.planCorrection(input, candidate, { diagnostics: ['count mismatch'] }),
    { mode: 'FULL_REGENERATION' },
  );

  assert.deepEqual(
    validator.planCorrection(input, candidate, {
      issues: [{
        scope: 'GLOBAL', criterion: 'coverage', reason: 'Falta tema.', correctionInstruction: 'Regenerar.',
      }],
    }),
    { mode: 'FULL_REGENERATION' },
  );

  // Two feedback issues on same distractor deduplicate to one target.
  assert.deepEqual(
    validator.planCorrection(input, candidate, {
      issues: [
        { scope: 'FEEDBACK', questionId: 'q1', optionId: 'B', criterion: 'indirectness', reason: 'Directo.', correctionInstruction: 'Cambiar.' },
        { scope: 'FEEDBACK', questionId: 'q1', optionId: 'B', criterion: 'diagnosticPrudence', reason: 'Cerrado.', correctionInstruction: 'Cambiar.' },
      ],
    }),
    { mode: 'TARGETED', authorizedTargets: [{ scope: 'FEEDBACK', questionId: 'q1', optionId: 'B' }] },
  );

  // Question replacement absorbs feedback targets on that same question (D11.5).
  assert.deepEqual(
    validator.planCorrection(input, candidate, {
      issues: [
        { scope: 'QUESTION', questionId: 'q1', criterion: 'clarity', reason: 'Ambigua.', correctionInstruction: 'Reescribir.' },
        { scope: 'FEEDBACK', questionId: 'q1', optionId: 'B', criterion: 'indirectness', reason: 'Directo.', correctionInstruction: 'Cambiar.' },
        { scope: 'FEEDBACK', questionId: 'q2', optionId: 'C', criterion: 'clarity', reason: 'Oscuro.', correctionInstruction: 'Aclarar.' },
      ],
    }),
    {
      mode: 'TARGETED',
      authorizedTargets: [
        { scope: 'QUESTION', questionId: 'q1' },
        { scope: 'FEEDBACK', questionId: 'q2', optionId: 'C' },
      ],
    },
  );

  // Localized GLOBAL issue with valid targets plans TARGETED.
  assert.deepEqual(
    validator.planCorrection(input, candidate, {
      issues: [{
        scope: 'GLOBAL', criterion: 'coherence', reason: 'Desajuste en q2.', correctionInstruction: 'Ajustar q2.',
        targets: [{ scope: 'QUESTION', questionId: 'q2' }],
      }],
    }),
    { mode: 'TARGETED', authorizedTargets: [{ scope: 'QUESTION', questionId: 'q2' }] },
  );

  // Unknown target rejects plan.
  assert.equal(
    validator.planCorrection(input, candidate, {
      issues: [{ scope: 'FEEDBACK', questionId: 'q1', optionId: 'A', criterion: 'indirectness', reason: 'x', correctionInstruction: 'y' }],
    }),
    null,
  );
});

test('applyCorrection merges only exact authorized targets and rejects unauthorized, missing, duplicate or correct-option patches', () => {
  const candidate = makeCandidate();
  const baseCorrection = {
    mode: 'TARGETED',
    learningPathInput: input,
    candidate,
    authorizedTargets: [{ scope: 'FEEDBACK', questionId: 'q1', optionId: 'B' }],
    issues: [{ scope: 'FEEDBACK', questionId: 'q1', optionId: 'B', criterion: 'indirectness', reason: 'x', correctionInstruction: 'y' }],
  };

  const merged = validator.applyCorrection(baseCorrection, {
    feedbackReplacements: [{ questionId: 'q1', optionId: 'B', feedback: '¿Qué parte conserva su nombre?' }],
    questionReplacements: [],
  });
  assert.ok(merged);
  assert.equal(merged.questions[0].options[1].feedback, '¿Qué parte conserva su nombre?');
  assert.equal(merged.questions[0].options[2].feedback, candidate.questions[0].options[2].feedback);
  // Original candidate must remain unmutated.
  assert.equal(candidate.questions[0].options[1].feedback, '¿Qué conserva su etiqueta?');

  // Unauthorized distractor rejected.
  assert.equal(validator.applyCorrection(baseCorrection, {
    feedbackReplacements: [{ questionId: 'q1', optionId: 'C', feedback: 'No autorizado' }],
    questionReplacements: [],
  }), null);

  // Duplicate replacement rejected.
  assert.equal(validator.applyCorrection(baseCorrection, {
    feedbackReplacements: [
      { questionId: 'q1', optionId: 'B', feedback: 'Uno' },
      { questionId: 'q1', optionId: 'B', feedback: 'Dos' },
    ],
    questionReplacements: [],
  }), null);

  // Patching correct option rejected even if listed.
  assert.equal(validator.applyCorrection(
    { ...baseCorrection, authorizedTargets: [{ scope: 'FEEDBACK', questionId: 'q1', optionId: 'A' }] },
    { feedbackReplacements: [{ questionId: 'q1', optionId: 'A', feedback: 'Prohibido' }], questionReplacements: [] },
  ), null);

  // Missing one of two authorized targets rejected.
  assert.equal(validator.applyCorrection(
    {
      ...baseCorrection,
      authorizedTargets: [
        { scope: 'FEEDBACK', questionId: 'q1', optionId: 'B' },
        { scope: 'FEEDBACK', questionId: 'q2', optionId: 'C' },
      ],
    },
    { feedbackReplacements: [{ questionId: 'q1', optionId: 'B', feedback: 'Solo uno' }], questionReplacements: [] },
  ), null);
});

test('applyFallback returns deduplicated deterministic feedback and rejects correct option targets', () => {
  const candidate = makeCandidate();
  const replacements = validator.applyFallback(input, candidate, [
    { scope: 'FEEDBACK', questionId: 'q1', optionId: 'B', criterion: 'indirectness', reason: 'x', correctionInstruction: 'y' },
    { scope: 'FEEDBACK', questionId: 'q1', optionId: 'B', criterion: 'diagnosticPrudence', reason: 'x', correctionInstruction: 'y' },
  ]);
  assert.deepEqual(replacements, [
    { questionId: 'q1', optionId: 'B', feedback: DETERMINISTIC_FALLBACK_FEEDBACK },
  ]);

  assert.equal(
    validator.applyFallback(input, candidate, [
      { scope: 'FEEDBACK', questionId: 'q1', optionId: 'A', criterion: 'indirectness', reason: 'x', correctionInstruction: 'y' },
    ]),
    null,
  );
  assert.equal(validator.validateReport(input, candidate, { rubricVersion: RUBRIC_VERSION }), false);
});
