import { z } from 'zod';
import type {
  SessionError,
  SessionFeedback,
  SessionPhase,
  SessionStatus,
  StudentAnswer,
} from '../domain/study-session';

const nonEmptyId = z.string().min(1).refine(value => value.trim().length > 0);

export const createSessionRequestSchema = z.strictObject({
  subjectId: nonEmptyId,
  topicId: nonEmptyId,
});

export type CreateSessionRequestDto = z.infer<typeof createSessionRequestSchema>;

export const submitAnswerRequestSchema = z.strictObject({
  questionId: z.string().min(1),
  optionId: z.string().min(1),
});

export const advanceSessionRequestSchema = submitAnswerRequestSchema.pick({ questionId: true });

export interface PreparingSessionResponseDto {
  sessionId: string;
  status: 'PREPARING';
}

export interface PublicOptionDto {
  id: string;
  text: string;
}

export interface PublicQuestionDto {
  id: string;
  statement: string;
  options: PublicOptionDto[];
}

export interface QuestionReviewDto {
  question: PublicQuestionDto;
  answer: StudentAnswer;
  feedback: SessionFeedback;
}

export interface PublicScenarioDto {
  title: string;
  description: string;
}

export interface SessionProgressDto {
  currentQuestion: number | null;
  answeredQuestions: number;
  totalQuestions: number;
}

export interface SessionResponseDto {
  sessionId: string;
  subjectId: string;
  topicId: string;
  phase: SessionPhase;
  scenario: PublicScenarioDto | null;
  progress: SessionProgressDto | null;
  currentQuestion: PublicQuestionDto | null;
  answer: StudentAnswer | null;
  feedback: SessionFeedback | null;
  error: SessionError | null;
  status: SessionStatus;
}
