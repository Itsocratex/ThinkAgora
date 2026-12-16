import type { RefinementCtx } from 'zod';
import {
  learningPathCandidateSchema,
  targetedCorrectionOutputSchema,
} from '../../graphs/learning-path/learning-path.contracts';
import type { LearningPathCandidate, LearningPathInput } from '../../graphs/learning-path/learning-path.contracts';

const distractorFields = ['possibleMisconception', 'feedback'] as const;
type QuestionField = 'questions' | 'questionReplacements';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeQuestions(output: unknown, field: QuestionField): unknown {
  if (!isRecord(output)) return output;
  const questions = output[field];
  if (!Array.isArray(questions)) return output;

  return {
    ...output,
    [field]: questions.map(question => {
      if (!isRecord(question) || typeof question.correctOptionId !== 'string'
        || question.correctOptionId.trim().length === 0 || !Array.isArray(question.options)) {
        return question;
      }
      const options = question.options;
      const matchesCorrect = (option: unknown): option is Record<string, unknown> =>
        isRecord(option) && option.id === question.correctOptionId;
      if (options.filter(matchesCorrect).length !== 1) return question;

      return {
        ...question,
        options: options.map(option => {
          if (!matchesCorrect(option)) return option;
          const normalized = { ...option };
          for (const key of distractorFields) {
            const value = normalized[key];
            if (value === null || (typeof value === 'string' && value.trim().length === 0)) {
              delete normalized[key];
            }
          }
          return normalized;
        }),
      };
    }),
  };
}

function requireDistractorFields(
  questions: LearningPathCandidate['questions'], field: QuestionField, context: RefinementCtx,
): void {
  questions.forEach((question, questionIndex) => {
    question.options.forEach((option, optionIndex) => {
      if (option.id === question.correctOptionId) return;
      for (const key of distractorFields) {
        if (option[key] === undefined) {
          context.addIssue({
            code: 'custom',
            path: [field, questionIndex, 'options', optionIndex, key],
            message: `${key} is required for incorrect alternatives.`,
          });
        }
      }
    });
  });
}

export const tutorCandidateOutput = {
  schema: learningPathCandidateSchema.superRefine((candidate, context) =>
    requireDistractorFields(candidate.questions, 'questions', context)),
  normalizeOutput: (output: unknown) => normalizeQuestions(output, 'questions'),
};

export function tutorCandidateOutputFor(scenario: LearningPathInput['predefinedNarrative']) {
  if (!scenario) return tutorCandidateOutput;
  return {
    ...tutorCandidateOutput,
    normalizeOutput(output: unknown): unknown {
      const normalized = tutorCandidateOutput.normalizeOutput(output);
      if (!isRecord(normalized) || !isRecord(normalized.narrativeContext)) return normalized;
      return {
        ...normalized,
        narrativeContext: {
          ...normalized.narrativeContext,
          title: scenario.title,
          description: scenario.description,
        },
      };
    },
  };
}

export const tutorCorrectionOutput = {
  schema: targetedCorrectionOutputSchema.superRefine((correction, context) =>
    requireDistractorFields(correction.questionReplacements, 'questionReplacements', context)),
  normalizeOutput: (output: unknown) => normalizeQuestions(output, 'questionReplacements'),
};
