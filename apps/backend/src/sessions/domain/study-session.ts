import type { FeedbackType, LearningPath } from './learning-path.types';

export type SessionStatus = 'PREPARING' | 'AWAITING_ANSWER' | 'FEEDBACK_READY' | 'COMPLETED' | 'ERROR';
export type SessionPhase = 'FUNDAMENTALS';
export type PreparationOperationType = 'GENERATE_LEARNING_PATH';

export interface ActivePreparationOperation {
  readonly id: string;
  readonly type: PreparationOperationType;
  readonly startedAt: string;
}

export interface StudentAnswer {
  readonly questionId: string;
  readonly selectedOptionId: string;
  readonly isCorrect: boolean;
}

export interface SessionFeedback {
  readonly type: FeedbackType;
  readonly text: string;
}

const CONFIRMATION_FEEDBACK: SessionFeedback = {
  type: 'CONFIRMATION',
  text: 'Elegiste la opción que describe con mayor precisión el concepto.',
};

type SubmitAnswerResult = 'RECORDED' | 'ANSWER_ALREADY_REGISTERED' | 'INVALID_SESSION_STATE'
  | 'INVALID_OPTION' | 'INVALID_LEARNING_PATH';

export interface SessionError {
  readonly code: string;
  readonly message: string;
  readonly retryable: boolean;
  readonly operation: PreparationOperationType | null;
}

export interface StudySessionState {
  readonly id: string;
  readonly subjectId: string;
  readonly topicId: string;
  readonly phase: SessionPhase;
  status: SessionStatus;
  version: number;
  activeOperation: ActivePreparationOperation | null;
  manualRetriesUsed: number;
  learningPath: LearningPath | null;
  currentQuestionIndex: number | null;
  answeredQuestionsCount: number;
  currentAnswer: StudentAnswer | null;
  currentFeedback: SessionFeedback | null;
  error: SessionError | null;
}

export class StudySession {
  private readonly state: StudySessionState;

  private constructor(state: StudySessionState) {
    this.state = state;
  }

  static createPreparing(params: {
    id: string;
    subjectId: string;
    topicId: string;
    operationId: string;
    startedAt: string;
  }): StudySession {
    return new StudySession({
      id: params.id,
      subjectId: params.subjectId,
      topicId: params.topicId,
      phase: 'FUNDAMENTALS',
      status: 'PREPARING',
      version: 1,
      activeOperation: {
        id: params.operationId,
        type: 'GENERATE_LEARNING_PATH',
        startedAt: params.startedAt,
      },
      manualRetriesUsed: 0,
      learningPath: null,
      currentQuestionIndex: null,
      answeredQuestionsCount: 0,
      currentAnswer: null,
      currentFeedback: null,
      error: null,
    });
  }

  static fromSnapshot(snapshot: StudySessionState): StudySession {
    return new StudySession(structuredClone(snapshot));
  }

  get id(): string { return this.state.id; }
  get subjectId(): string { return this.state.subjectId; }
  get topicId(): string { return this.state.topicId; }
  get phase(): SessionPhase { return this.state.phase; }
  get status(): SessionStatus { return this.state.status; }
  get version(): number { return this.state.version; }
  get activeOperation(): ActivePreparationOperation | null {
    return this.state.activeOperation ? { ...this.state.activeOperation } : null;
  }
  get learningPath(): LearningPath | null { return this.state.learningPath; }
  get currentQuestionIndex(): number | null { return this.state.currentQuestionIndex; }
  get answeredQuestionsCount(): number { return this.state.answeredQuestionsCount; }
  get currentAnswer(): StudentAnswer | null { return this.state.currentAnswer; }
  get currentFeedback(): SessionFeedback | null { return this.state.currentFeedback; }
  get error(): SessionError | null { return this.state.error; }

  approveLearningPath(operationId: string, learningPath: LearningPath): boolean {
    if (this.state.status !== 'PREPARING' || this.state.activeOperation?.id !== operationId) {
      return false;
    }
    if (learningPath.questions.length === 0) {
      return false;
    }
    this.state.learningPath = structuredClone(learningPath);
    this.state.status = 'AWAITING_ANSWER';
    this.state.currentQuestionIndex = 0;
    this.state.answeredQuestionsCount = 0;
    this.state.currentAnswer = null;
    this.state.currentFeedback = null;
    this.state.activeOperation = null;
    this.state.error = null;
    return true;
  }

  failPreparation(operationId: string, retryable: boolean): boolean {
    if (this.state.status !== 'PREPARING' || this.state.activeOperation?.id !== operationId) {
      return false;
    }
    this.state.status = 'ERROR';
    this.state.activeOperation = null;
    this.state.error = {
      code: 'LEARNING_PATH_GENERATION_FAILED',
      message: 'No fue posible preparar la sesión.',
      retryable: retryable && this.state.manualRetriesUsed < 1,
      operation: 'GENERATE_LEARNING_PATH',
    };
    return true;
  }

  submitAnswer(questionId: string, optionId: string): SubmitAnswerResult {
    if (this.state.currentAnswer?.questionId === questionId) {
      return 'ANSWER_ALREADY_REGISTERED';
    }
    if (this.state.status !== 'AWAITING_ANSWER' || this.state.currentAnswer) {
      return 'INVALID_SESSION_STATE';
    }

    const index = this.state.currentQuestionIndex;
    const question = index === null ? undefined : this.state.learningPath?.questions[index];
    if (!question) return 'INVALID_LEARNING_PATH';
    if (question.id !== questionId) return 'INVALID_SESSION_STATE';

    const option = question.options.find(item => item.id === optionId);
    if (!option) return 'INVALID_OPTION';

    const isCorrect = option.id === question.correctOptionId;
    const feedback = isCorrect ? CONFIRMATION_FEEDBACK : option.feedback;
    if (!feedback) return 'INVALID_LEARNING_PATH';

    this.state.currentAnswer = { questionId, selectedOptionId: option.id, isCorrect };
    this.state.currentFeedback = { type: feedback.type, text: feedback.text };
    this.state.answeredQuestionsCount += 1;
    this.state.status = 'FEEDBACK_READY';
    return 'RECORDED';
  }

  snapshot(): StudySessionState {
    return structuredClone(this.state);
  }
}
