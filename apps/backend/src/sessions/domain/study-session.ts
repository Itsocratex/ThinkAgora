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

  snapshot(): StudySessionState {
    return structuredClone(this.state);
  }
}
