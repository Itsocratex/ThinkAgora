require('reflect-metadata');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { z } = require('zod');
const {
  FEEDBACK_CRITERIA,
  GLOBAL_CRITERIA,
  QUESTION_CRITERIA,
  RUBRIC_VERSION,
  evaluationInputSchema,
  evaluationResultSchema,
} = require('../dist/tutoring/graphs/learning-path/learning-path.contracts.js');
const {
  evaluationReportSchemaFor,
  findEvaluationReportViolations,
  fullEvaluationScope,
  validateEvaluationReport,
} = require('../dist/tutoring/validators/evaluation-report.validator.js');

const input = {
  subject: 'Introducción a la programación',
  topic: 'Variables',
  phase: 'FUNDAMENTALS',
  learningObjective: 'Comprender cómo se almacenan y reasignan valores en variables.',
  academicContext: {
    sources: [{ sourceId: 's1', content: 'Una variable asocia un identificador a un valor reasignable.' }],
  },
  narrativeTheme: 'Fútbol',
  questionCount: 2,
  optionsPerQuestion: 3,
};

function makeCandidate(firstQuestionId = 'q1') {
  return {
    conceptualPlan: {
      prioritizationRationale: 'Cubre almacenamiento y reasignación en orden progresivo.',
      concepts: [{ id: 'c1', concept: 'Variable', objective: 'Distinguir identificador y valor' }],
    },
    narrativeContext: {
      title: 'Marcador del partido',
      description: 'El marcador actualiza el conteo de goles.',
      mappings: [{ academicConcept: 'Variable', narrativeElement: 'Casilla del marcador' }],
      limitations: ['No modela tipos de datos.'],
    },
    questions: [
      {
        id: firstQuestionId,
        conceptIds: ['c1'],
        statement: 'Si el marcador pasa de 1 a 2, ¿qué cambia?',
        options: [
          { id: 'A', text: 'El valor guardado en la casilla.' },
          {
            id: 'B', text: 'El nombre de la casilla.',
            possibleMisconception: 'Confunde identificador y valor.',
            feedback: '¿Qué parte del marcador conserva su etiqueta tras el gol?',
          },
          {
            id: 'C', text: 'El deporte del partido.',
            possibleMisconception: 'Confunde el contexto con el dato.',
            feedback: '¿Un gol modifica el tipo de evento o solo el número registrado?',
          },
        ],
        correctOptionId: 'A',
        academicJustification: 'Reasignar actualiza el valor manteniendo el identificador.',
        sourceIds: ['s1'],
      },
      {
        id: 'q2',
        conceptIds: ['c1'],
        statement: '¿Qué ocurre con el valor anterior al reasignar?',
        options: [
          { id: 'A', text: 'Se reemplaza por el nuevo valor.' },
          {
            id: 'B', text: 'Se acumulan ambos valores en la misma casilla.',
            possibleMisconception: 'Confunde reasignar con agregar a una lista.',
            feedback: '¿Cuántos valores simultáneos muestra una misma casilla del marcador?',
          },
          {
            id: 'C', text: 'Se elimina la variable por completo.',
            possibleMisconception: 'Confunde reasignar con destruir.',
            feedback: '¿La casilla desaparece o continúa disponible con otro número?',
          },
        ],
        correctOptionId: 'A',
        academicJustification: 'La variable retiene el último valor asignado.',
        sourceIds: ['s1'],
      },
    ],
  };
}

function makeReport(firstQuestionId = 'q1') {
  const questionCriteria = () => ({
    academicFidelity: 1,
    conceptualAlignment: 1,
    reflection: 1,
    clarity: 1,
    uniqueCorrectAnswer: 1,
    distractorQuality: 1,
    indirectness: 1,
    narrativeConsistency: 1,
  });
  const feedbackCriteria = () => ({
    relevance: 1,
    academicFidelity: 1,
    indirectness: 1,
    usefulness: 1,
    clarity: 1,
    diagnosticPrudence: 1,
  });
  return {
    rubricVersion: RUBRIC_VERSION,
    questionChecks: [
      { questionId: firstQuestionId, verdict: 1 },
      { questionId: 'q2', verdict: 1 },
    ],
    feedbackChecks: [
      { questionId: firstQuestionId, optionId: 'B', verdict: 1 },
      { questionId: firstQuestionId, optionId: 'C', verdict: 1 },
      { questionId: 'q2', optionId: 'B', verdict: 1 },
      { questionId: 'q2', optionId: 'C', verdict: 1 },
    ],    globalChecks: { coverage: 1, progression: 1, coherence: 1 },
    issues: [],
    formatVersion: 'EvaluationReport-v2',
    scope: { mode: 'FULL', candidateRevision: 1, questionIds: [firstQuestionId, 'q2'] },
  };
}

test('evaluationResultSchema generates an explicit JSON Schema for non-strict tool_use', () => {
  const schema = z.toJSONSchema(evaluationResultSchema, { io: 'input' });
  const refinedSchema = z.toJSONSchema(evaluationReportSchemaFor(makeCandidate(), fullEvaluationScope(makeCandidate())), { io: 'input' });
  assert.deepEqual(refinedSchema, schema);
  assert.equal(schema.type, 'object');
  assert.equal(schema.additionalProperties, false);
  assert.equal(schema.properties.rubricVersion.const, 'D11.5-v2');

  assert.equal(schema.properties.formatVersion.const, 'EvaluationReport-v2');
  assert.equal(schema.properties.suggestions, undefined);
  assert.deepEqual(schema.properties.questionChecks.items.required, ['questionId', 'verdict']);
  assert.deepEqual(schema.properties.feedbackChecks.items.required, ['questionId', 'optionId', 'verdict']);
  assert.deepEqual(schema.properties.globalChecks.required, [...GLOBAL_CRITERIA]);
  // Inspect issues and nested GLOBAL.targets (oneOf + minLength/minItems used under non-strict tool_use).
  const issueBranches = schema.properties.issues.items.oneOf;
  assert.equal(issueBranches.length, 3);
  assert.deepEqual(issueBranches.map(branch => branch.properties.scope.const), ['QUESTION', 'FEEDBACK', 'GLOBAL']);
  for (const branch of issueBranches) {
    assert.equal(branch.additionalProperties, false);
  }
  const globalBranch = issueBranches[2];
  assert.equal(globalBranch.properties.targets.minItems, 1);
  const targetBranches = globalBranch.properties.targets.items.oneOf;
  assert.equal(targetBranches.length, 2);
  assert.deepEqual(targetBranches.map(branch => branch.properties.scope.const), ['QUESTION', 'FEEDBACK']);

  assert.ok(QUESTION_CRITERIA.includes('narrativeConsistency'));
  assert.equal(QUESTION_CRITERIA.length, 8);
  assert.equal(FEEDBACK_CRITERIA.length, 6);
  assert.equal(GLOBAL_CRITERIA.length, 3);
});

test('evaluationInputSchema accepts valid input + candidate and rejects missing academic sources', () => {
  const candidate = makeCandidate();
  assert.equal(evaluationInputSchema.safeParse({ learningPathInput: input, candidate }).success, true);
  assert.equal(evaluationInputSchema.safeParse({
    learningPathInput: { ...input, academicContext: { sources: [] } },
    candidate,
  }).success, false);
});

test('evaluationResultSchema rejects missing criteria, unknown criteria, non-binary values and invalid issues', () => {
  const valid = makeReport();
  assert.equal(evaluationResultSchema.safeParse(valid).success, true);

  const missingNarrative = makeReport();
  delete missingNarrative.questionChecks[0].verdict;
  assert.equal(evaluationResultSchema.safeParse(missingNarrative).success, false);

  const unknownCriterion = makeReport();
  unknownCriterion.globalChecks.style = 1;
  assert.equal(evaluationResultSchema.safeParse(unknownCriterion).success, false);

  for (const badValue of [-1, 0.5, 2, '1', true, null, undefined]) {
    const invalidValue = makeReport();
    invalidValue.feedbackChecks[0].verdict = badValue;
    assert.equal(evaluationResultSchema.safeParse(invalidValue).success, false, String(badValue));
  }

  const wrongRubric = makeReport();
  wrongRubric.rubricVersion = 'D11.5-v1';
  assert.equal(evaluationResultSchema.safeParse(wrongRubric).success, false);

  const emptyInstruction = makeReport();
  emptyInstruction.globalChecks.coverage = 0;
  emptyInstruction.issues.push({
    scope: 'GLOBAL', criterion: 'coverage', reason: 'Falta un concepto.', correctionInstruction: '   ',
  });
  assert.equal(evaluationResultSchema.safeParse(emptyInstruction).success, false);

  const emptyTargets = makeReport();
  emptyTargets.globalChecks.coherence = 0;
  emptyTargets.issues.push({
    scope: 'GLOBAL', criterion: 'coherence', reason: 'Desajuste.', correctionInstruction: 'Ajustar.', targets: [],
  });
  assert.equal(evaluationResultSchema.safeParse(emptyTargets).success, false);
});

test('validateEvaluationReport accepts complete consistent reports with and without defects', () => {
  const candidate = makeCandidate();
  assert.equal(validateEvaluationReport(input, candidate, makeReport()), true);

  const withDefects = makeReport();
  withDefects.questionChecks[0].verdict = 0;
  withDefects.feedbackChecks[1].verdict = 0;
  withDefects.globalChecks.progression = 0;
  withDefects.issues.push(
    {
      scope: 'QUESTION', questionId: 'q1', criterion: 'narrativeConsistency',
      reason: 'La analogía contradice la fuente.', correctionInstruction: 'Ajustar el enunciado a la fuente.',
    },
    {
      scope: 'FEEDBACK', questionId: 'q1', optionId: 'C', criterion: 'diagnosticPrudence',
      reason: 'Afirma una confusión sin prudencia.', correctionInstruction: 'Formular una pregunta hipotética.',
    },
    {
      scope: 'GLOBAL', criterion: 'progression',
      reason: 'El orden invierte dependencias.', correctionInstruction: 'Reordenar las preguntas.',
      targets: [{ scope: 'QUESTION', questionId: 'q2' }, { scope: 'FEEDBACK', questionId: 'q1', optionId: 'B' }],
    },
  );
  assert.equal(validateEvaluationReport(input, candidate, withDefects), true);
  assert.equal(evaluationReportSchemaFor(candidate, fullEvaluationScope(candidate)).safeParse(withDefects).success, true);
});

test('validateEvaluationReport rejects incomplete checks, duplicates, unknown IDs and correct-option feedback', () => {
  const candidate = makeCandidate();
  const cases = [
    ['missing questionCheck', (r) => { r.questionChecks.pop(); }],
    ['duplicate questionCheck', (r) => { r.questionChecks.push(structuredClone(r.questionChecks[0])); }],
    ['unknown questionId', (r) => { r.questionChecks[1].questionId = 'q99'; }],
    ['missing feedbackCheck', (r) => { r.feedbackChecks.pop(); }],
    ['duplicate feedbackCheck', (r) => { r.feedbackChecks.push(structuredClone(r.feedbackChecks[0])); }],
    ['unknown optionId', (r) => { r.feedbackChecks[0].optionId = 'Z'; }],
    ['feedbackCheck on correct option', (r) => {
      r.feedbackChecks.push({ ...structuredClone(r.feedbackChecks[0]), optionId: 'A' });
    }],
  ];
  for (const [label, mutate] of cases) {
    const report = makeReport();
    mutate(report);
    assert.equal(validateEvaluationReport(input, candidate, report), false, label);
    assert.ok(findEvaluationReportViolations(candidate, report).length > 0, label);
  }
});

test('compact local report must echo the revision and cover only the requested question and its distractors', () => {
  const candidate = makeCandidate();
  const scope = { mode: 'LOCAL', candidateRevision: 2, questionIds: ['q2'] };
  const report = makeReport();
  report.scope = structuredClone(scope);
  report.questionChecks.shift();
  report.feedbackChecks = report.feedbackChecks.filter(check => check.questionId === 'q2');
  assert.equal(validateEvaluationReport(input, candidate, report, scope), true);
  for (const mutate of [
    copy => { copy.scope.candidateRevision = 1; },
    copy => { copy.scope.questionIds.push('q2'); },
    copy => { copy.feedbackChecks.pop(); },
    copy => { copy.questionChecks.push({ questionId: 'q1', verdict: 1 }); },
    copy => { copy.suggestions = []; },
  ]) {
    const copy = structuredClone(report);
    mutate(copy);
    assert.equal(validateEvaluationReport(input, candidate, copy, scope), false);
  }
});

test('validateEvaluationReport enforces agreement between verdicts and findings and valid global targets', () => {
  const candidate = makeCandidate();
  const cases = [
    ['zero without issue', (r) => { r.questionChecks[0].verdict = 0; }],
    ['issue for passing criterion', (r) => {
      r.issues.push({
        scope: 'QUESTION', questionId: 'q1', criterion: 'clarity',
        reason: 'Contradictorio.', correctionInstruction: 'Cambiar.',
      });
    }],
    ['duplicate issue', (r) => {
      r.feedbackChecks[0].verdict = 0;
      const issue = {
        scope: 'FEEDBACK', questionId: 'q1', optionId: 'B', criterion: 'indirectness',
        reason: 'Revela respuesta.', correctionInstruction: 'Hacer pregunta indirecta.',
      };
      r.issues.push(issue, structuredClone(issue));
    }],
    ['global target referencing correct option', (r) => {
      r.globalChecks.coherence = 0;
      r.issues.push({
        scope: 'GLOBAL', criterion: 'coherence', reason: 'Incoherencia.', correctionInstruction: 'Corregir.',
        targets: [{ scope: 'FEEDBACK', questionId: 'q1', optionId: 'A' }],
      });
    }],
    ['global target referencing unknown question', (r) => {
      r.globalChecks.coverage = 0;
      r.issues.push({
        scope: 'GLOBAL', criterion: 'coverage', reason: 'Falta tema.', correctionInstruction: 'Añadir tema.',
        targets: [{ scope: 'QUESTION', questionId: 'q404' }],
      });
    }],
    ['global FEEDBACK target referencing unknown optionId in existing question', (r) => {
      r.globalChecks.coherence = 0;
      r.issues.push({
        scope: 'GLOBAL', criterion: 'coherence', reason: 'Incoherencia.', correctionInstruction: 'Corregir.',
        targets: [{ scope: 'FEEDBACK', questionId: 'q1', optionId: 'Z' }],
      });
    }],
    ['duplicate global QUESTION targets', (r) => {
      r.globalChecks.coherence = 0;
      r.issues.push({
        scope: 'GLOBAL', criterion: 'coherence', reason: 'Incoherencia.', correctionInstruction: 'Corregir.',
        targets: [{ scope: 'QUESTION', questionId: 'q1' }, { scope: 'QUESTION', questionId: 'q1' }],
      });
    }],
    ['duplicate global FEEDBACK targets', (r) => {
      r.globalChecks.coherence = 0;
      r.issues.push({
        scope: 'GLOBAL', criterion: 'coherence', reason: 'Incoherencia.', correctionInstruction: 'Corregir.',
        targets: [
          { scope: 'FEEDBACK', questionId: 'q1', optionId: 'B' },
          { scope: 'FEEDBACK', questionId: 'q1', optionId: 'B' },
        ],
      });
    }],
  ];
  for (const [label, mutate] of cases) {
    const report = makeReport();
    mutate(report);
    assert.equal(validateEvaluationReport(input, candidate, report), false, label);
    assert.equal(evaluationReportSchemaFor(candidate, fullEvaluationScope(candidate)).safeParse(report).success, false, label);
  }
});

test('validateEvaluationReport supports multiple failing criteria on the same distractor and same question', () => {
  const candidate = makeCandidate();
  const report = makeReport();
  report.questionChecks[0].verdict = 0;
  report.feedbackChecks[0].verdict = 0;
  report.issues.push(
    {
      scope: 'QUESTION', questionId: 'q1', criterion: 'clarity',
      reason: 'El enunciado es ambiguo.', correctionInstruction: 'Precisar la pregunta sin cambiar el concepto.',
    },
    {
      scope: 'QUESTION', questionId: 'q1', criterion: 'narrativeConsistency',
      reason: 'La analogía confunde el dato con el marcador.', correctionInstruction: 'Alinear la analogía con la fuente.',
    },
    {
      scope: 'FEEDBACK', questionId: 'q1', optionId: 'B', criterion: 'indirectness',
      reason: 'Adelanta la respuesta correcta.', correctionInstruction: 'Formular una pregunta socrática sin revelar la solución.',
    },
    {
      scope: 'FEEDBACK', questionId: 'q1', optionId: 'B', criterion: 'diagnosticPrudence',
      reason: 'Afirma un diagnóstico cerrado.', correctionInstruction: 'Plantear la confusión como hipótesis.',
    },
  );
  assert.equal(validateEvaluationReport(input, candidate, report), true);
  assert.equal(evaluationReportSchemaFor(candidate, fullEvaluationScope(candidate)).safeParse(report).success, true);

  const incomplete = structuredClone(report);
  incomplete.issues = incomplete.issues.filter(issue => issue.scope !== 'FEEDBACK');
  assert.equal(validateEvaluationReport(input, candidate, incomplete), false);
});

test('validateEvaluationReport prevents slash collisions between questionId and optionId', () => {
  const candidate = makeCandidate('Q/1');
  const report = makeReport('Q/1');
  report.feedbackChecks[0].verdict = 0;
  report.issues.push({
    scope: 'FEEDBACK', questionId: 'Q', optionId: '1/B', criterion: 'indirectness',
    reason: 'Colisión.', correctionInstruction: 'Rechazar.',
  });
  assert.equal(validateEvaluationReport(input, candidate, report), false);
});
