import type {
  CorrectionTarget,
  LearningPathCandidate,
} from '../../tutoring/graphs/learning-path/learning-path.contracts';

export type FeedbackType = 'CONFIRMATION' | 'SOCRATIC' | 'FALLBACK';

export interface DistractorFeedback {
  readonly type: 'SOCRATIC' | 'FALLBACK';
  readonly text: string;
}

export interface LearningPathOption {
  readonly id: string;
  readonly text: string;
  readonly possibleMisconception?: string;
  readonly feedback?: DistractorFeedback;
}

export interface LearningPathQuestion {
  readonly id: string;
  readonly conceptIds: readonly string[];
  readonly statement: string;
  readonly options: readonly LearningPathOption[];
  readonly correctOptionId: string;
  readonly academicJustification: string;
  readonly sourceIds: readonly string[];
}

export interface LearningPathScenario {
  readonly title: string;
  readonly description: string;
}

export interface LearningPath {
  readonly scenario: LearningPathScenario;
  readonly questions: readonly LearningPathQuestion[];
}

export function toApprovedLearningPath(
  candidate: LearningPathCandidate,
  fallbackTargets: readonly CorrectionTarget[],
): LearningPath {
  const fallbackKeys = new Set(
    fallbackTargets
      .filter((target): target is Extract<CorrectionTarget, { scope: 'FEEDBACK' }> => target.scope === 'FEEDBACK')
      .map(target => JSON.stringify([target.questionId, target.optionId])),
  );

  return {
    scenario: {
      title: candidate.narrativeContext.title,
      description: candidate.narrativeContext.description,
    },
    questions: candidate.questions.map(question => ({
      id: question.id,
      conceptIds: [...question.conceptIds],
      statement: question.statement,
      options: question.options.map(option => {
        if (option.id === question.correctOptionId) {
          return { id: option.id, text: option.text };
        }
        const isFallback = fallbackKeys.has(JSON.stringify([question.id, option.id]));
        return {
          id: option.id,
          text: option.text,
          possibleMisconception: option.possibleMisconception,
          feedback: option.feedback === undefined
            ? undefined
            : { type: isFallback ? 'FALLBACK' : 'SOCRATIC', text: option.feedback },
        };
      }),
      correctOptionId: question.correctOptionId,
      academicJustification: question.academicJustification,
      sourceIds: [...question.sourceIds],
    })),
  };
}
