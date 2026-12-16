import type { StudySession } from '../domain/study-session';
import type { LearningPathQuestion } from '../domain/learning-path.types';
import type { PublicQuestionDto, SessionResponseDto } from '../dto/session.dto';

export class SessionMapper {
  static toPublicQuestion(question: LearningPathQuestion): PublicQuestionDto {
    return {
      id: question.id,
      statement: question.statement,
      options: question.options.map(({ id, text }) => ({ id, text })),
    };
  }

  static toDto(session: StudySession): SessionResponseDto {
    const base = {
      sessionId: session.id,
      subjectId: session.subjectId,
      topicId: session.topicId,
      phase: session.phase,
    };

    if (session.status === 'PREPARING') {
      return {
        ...base,
        scenario: null,
        progress: null,
        currentQuestion: null,
        answer: null,
        feedback: null,
        error: null,
        status: 'PREPARING',
      };
    }

    if (session.status === 'ERROR') {
      return {
        ...base,
        scenario: null,
        progress: null,
        currentQuestion: null,
        answer: null,
        feedback: null,
        error: session.error ? { ...session.error } : null,
        status: 'ERROR',
      };
    }

    const learningPath = session.learningPath;
    if (!learningPath) {
      return {
        ...base,
        scenario: null,
        progress: null,
        currentQuestion: null,
        answer: null,
        feedback: null,
        error: {
          code: 'LEARNING_PATH_GENERATION_FAILED',
          message: 'No fue posible preparar la sesión.',
          retryable: false,
          operation: null,
        },
        status: 'ERROR',
      };
    }

    const scenario = {
      title: learningPath.scenario.title,
      description: learningPath.scenario.description,
    };
    const totalQuestions = learningPath.questions.length;

    if (session.status === 'COMPLETED') {
      return {
        ...base,
        scenario,
        progress: {
          currentQuestion: null,
          answeredQuestions: session.answeredQuestionsCount,
          totalQuestions,
        },
        currentQuestion: null,
        answer: null,
        feedback: null,
        error: null,
        status: 'COMPLETED',
      };
    }

    const index = session.currentQuestionIndex ?? 0;
    const activeQuestion = learningPath.questions[index];
    const currentQuestion = activeQuestion ? this.toPublicQuestion(activeQuestion) : null;

    return {
      ...base,
      scenario,
      progress: {
        currentQuestion: activeQuestion ? index + 1 : null,
        answeredQuestions: session.answeredQuestionsCount,
        totalQuestions,
      },
      currentQuestion,
      answer: session.status === 'FEEDBACK_READY' && session.currentAnswer
        ? { ...session.currentAnswer }
        : null,
      feedback: session.status === 'FEEDBACK_READY' && session.currentFeedback
        ? { ...session.currentFeedback }
        : null,
      error: null,
      status: session.status,
    };
  }
}
