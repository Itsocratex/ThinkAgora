import { evaluationInputSchema } from '../../graphs/learning-path/learning-path.contracts';
import type {
  LearningPathCandidate,
  LearningPathInput,
} from '../../graphs/learning-path/learning-path.contracts';

export class EvaluatorInputError extends Error {
  readonly code = 'INVALID_EVALUATION_INPUT' as const;

  constructor(readonly issues: readonly string[]) {
    super(`Invalid evaluation input: ${issues.join('; ')}`);
    this.name = 'EvaluatorInputError';
  }
}

export function validateEvaluationInput(
  input: LearningPathInput,
  candidate: LearningPathCandidate,
): void {
  const parsed = evaluationInputSchema.safeParse({ learningPathInput: input, candidate });
  if (!parsed.success) {
    throw new EvaluatorInputError(
      parsed.error.issues.map(issue => `${issue.path.join('.') || 'root'}: ${issue.message}`),
    );
  }

  const issues: string[] = [];
  const { learningPathInput, candidate: validCandidate } = parsed.data;

  const sourceIds = new Set<string>();
  for (const source of learningPathInput.academicContext.sources) {
    if (sourceIds.has(source.sourceId)) {
      issues.push(`Duplicate sourceId "${source.sourceId}" in academicContext.sources.`);
    }
    sourceIds.add(source.sourceId);
  }

  const conceptIds = new Set<string>();
  for (const concept of validCandidate.conceptualPlan.concepts) {
    if (conceptIds.has(concept.id)) {
      issues.push(`Duplicate concept id "${concept.id}" in conceptualPlan.concepts.`);
    }
    conceptIds.add(concept.id);
  }

  const questionIds = new Set<string>();
  if (validCandidate.questions.length !== learningPathInput.questionCount) {
    issues.push(
      `Candidate question count (${validCandidate.questions.length}) does not match configured questionCount (${learningPathInput.questionCount}).`,
    );
  }

  for (const question of validCandidate.questions) {
    if (questionIds.has(question.id)) {
      issues.push(`Duplicate question id "${question.id}" in candidate.questions.`);
    }
    questionIds.add(question.id);

    if (question.options.length !== learningPathInput.optionsPerQuestion) {
      issues.push(
        `Question "${question.id}" option count (${question.options.length}) does not match configured optionsPerQuestion (${learningPathInput.optionsPerQuestion}).`,
      );
    }

    const seenQuestionConcepts = new Set<string>();
    for (const conceptId of question.conceptIds) {
      if (seenQuestionConcepts.has(conceptId)) {
        issues.push(`Duplicate conceptId "${conceptId}" in question "${question.id}".`);
      }
      seenQuestionConcepts.add(conceptId);
      if (!conceptIds.has(conceptId)) {
        issues.push(`Unknown conceptId "${conceptId}" in question "${question.id}".`);
      }
    }

    const seenQuestionSources = new Set<string>();
    for (const sourceId of question.sourceIds) {
      if (seenQuestionSources.has(sourceId)) {
        issues.push(`Duplicate sourceId "${sourceId}" in question "${question.id}".`);
      }
      seenQuestionSources.add(sourceId);
      if (!sourceIds.has(sourceId)) {
        issues.push(`Unknown sourceId "${sourceId}" in question "${question.id}".`);
      }
    }

    const optionIds = new Set<string>();
    let correctOptionMatches = 0;
    let distractorCount = 0;

    for (const option of question.options) {
      if (optionIds.has(option.id)) {
        issues.push(`Duplicate option id "${option.id}" in question "${question.id}".`);
      }
      optionIds.add(option.id);

      if (option.id === question.correctOptionId) {
        correctOptionMatches++;
        if (option.feedback !== undefined) {
          issues.push(`Correct option "${option.id}" in question "${question.id}" must not include feedback.`);
        }
        if (option.possibleMisconception !== undefined) {
          issues.push(
            `Correct option "${option.id}" in question "${question.id}" must not include possibleMisconception.`,
          );
        }
      } else {
        distractorCount++;
        if (option.possibleMisconception === undefined) {
          issues.push(`Distractor "${option.id}" in question "${question.id}" is missing possibleMisconception.`);
        }
        if (option.feedback === undefined) {
          issues.push(`Distractor "${option.id}" in question "${question.id}" is missing feedback.`);
        }
      }
    }

    if (correctOptionMatches !== 1) {
      issues.push(`Question "${question.id}" must reference exactly one existing correctOptionId.`);
    }
    if (distractorCount === 0) {
      issues.push(`Question "${question.id}" must include at least one distractor to evaluate.`);
    }
  }

  if (issues.length > 0) {
    throw new EvaluatorInputError(issues);
  }
}
