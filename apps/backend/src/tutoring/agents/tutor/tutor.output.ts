import { randomInt } from 'node:crypto';
import { z } from 'zod';
import {
  generatedNarrativeSchema,
  learningPathCandidateSchema,
  questionSchema,
} from '../../graphs/learning-path/learning-path.contracts';
import type { LearningPathCandidate } from '../../graphs/learning-path/learning-path.contracts';

const option = questionSchema.shape.options.element;
const tutorQuestion = questionSchema.omit({ options: true, correctOptionId: true }).extend({
  correctOption: option.pick({ id: true, text: true }),
  distractors: z.array(option.extend({
    possibleMisconception: option.shape.possibleMisconception.unwrap(),
    feedback: option.shape.feedback.unwrap(),
  })).min(1),
});

export const tutorCandidateOutput = {
  schema: learningPathCandidateSchema.extend({
    narrativeContext: generatedNarrativeSchema,
    questions: z.array(tutorQuestion).min(1),
  }),
};
export const tutorFixedCandidateOutput = {
  schema: tutorCandidateOutput.schema.omit({ narrativeContext: true }),
};
export const tutorCorrectionOutput = {
  schema: z.strictObject({ questionReplacements: z.array(tutorQuestion) }),
};

type TutorQuestion = z.infer<typeof tutorQuestion>;
type Question = LearningPathCandidate['questions'][number];

function shuffle<T>(values: T[]): T[] {
  for (let index = values.length - 1; index > 0; index--) {
    const swap = randomInt(index + 1);
    [values[index], values[swap]] = [values[swap], values[index]];
  }
  return values;
}

export function placeTutorQuestions(questions: TutorQuestion[], optionsPerQuestion: number): Question[] {
  const positions = Array.from({ length: optionsPerQuestion }, (_, index) => index);
  let positionsForBatch: number[] = [];
  return questions.map((question, index) => {
    if (index % optionsPerQuestion === 0) positionsForBatch = shuffle([...positions]);
    return placeTutorQuestion(question, positionsForBatch[index % optionsPerQuestion]);
  });
}

export function placeTutorQuestion(
  { correctOption, distractors, ...question }: TutorQuestion,
  correctPosition: number,
  previousOptions?: Question['options'],
): Question {
  // Keep existing IDs in their visible slots where the replacement still contains those distractors.
  const options = [...distractors];
  if (previousOptions) {
    const previousPosition = new Map(previousOptions.map(({ id }, index) => [id, index]));
    options.sort((a, b) => (previousPosition.get(a.id) ?? previousOptions.length)
      - (previousPosition.get(b.id) ?? previousOptions.length));
  }
  return {
    ...question,
    correctOptionId: correctOption.id,
    options: [
      ...options.slice(0, correctPosition),
      correctOption,
      ...options.slice(correctPosition),
    ],
  };
}
