// Contrato de Fundamentos · Sprint 1 (openapi.yaml de Alexis, v0.9.0)

export type SessionStatus = "PREPARING" | "AWAITING_ANSWER" | "FEEDBACK_READY" | "COMPLETED" | "ERROR";

export type Option = { id: string; text: string };
export type Question = { id: string; statement: string; options: Option[] };
export type Scenario = { title: string; description: string };
export type Progress = { currentQuestion: number; answeredQuestions: number; totalQuestions: number };
export type Answer = { questionId: string; selectedOptionId: string; isCorrect: boolean };
export type FeedbackType = "CONFIRMATION" | "SOCRATIC" | "FALLBACK";
export type Feedback = { type: FeedbackType; text: string };


export type SessionError = {
  code: string;
  message: string;
  retryable: boolean;
  operation: "GENERATE_LEARNING_PATH" | null;
};

type SessionBase = {
  sessionId: string;
  subjectId: string;
  topicId: string;
  phase: "FUNDAMENTALS";
};

export type SessionPreparing = SessionBase & {
  status: "PREPARING";
  scenario: null; progress: null; currentQuestion: null;
  answer: null; feedback: null; error: null;
};

export type SessionAwaiting = SessionBase & {
  status: "AWAITING_ANSWER";
  scenario: Scenario; progress: Progress; currentQuestion: Question;
  answer: null; feedback: null; error: null;
};

export type SessionFeedbackReady = SessionBase & {
  status: "FEEDBACK_READY";
  scenario: Scenario; progress: Progress; currentQuestion: Question;
  answer: Answer; feedback: Feedback; error: null;
};

export type SessionFailed = SessionBase & {
  status: "ERROR";
  scenario: Scenario | null; progress: Progress | null; currentQuestion: Question | null;
  answer: Answer | null; feedback: null; error: SessionError;
};

export type SessionCompleted = SessionBase & {
  status: "COMPLETED";
  scenario: Scenario;
  progress: { currentQuestion: null; answeredQuestions: number; totalQuestions: number };
  currentQuestion: null; answer: null; feedback: null; error: null;
};

export type Session = SessionPreparing | SessionAwaiting | SessionFeedbackReady | SessionFailed | SessionCompleted;
export type Subject = { id: string; name: string };
// description: está en Figma pero aún no en el contrato
export type Topic = { id: string; name: string; description?: string };
export type QuestionReview = { question: Question; answer: Answer; feedback: Feedback };

export type PreparingResponse = { sessionId: string; status: "PREPARING" };

// Propuesta de errores, pendiente de consenso con Frontend
export type HttpErrorCode =
  | "INVALID_REQUEST"
  | "SESSION_NOT_FOUND"
  | "TOPIC_NOT_FOUND"
  | "RESOURCE_NOT_FOUND"
  | "INVALID_SESSION_STATE"
  | "ANSWER_ALREADY_REGISTERED"
  | "RETRY_LIMIT_REACHED"
  | "INTERNAL_ERROR";