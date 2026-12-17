import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { CatalogService } from '../catalog/catalog.service';
import { HttpApiError } from '../http/http-api-error';
import { StudySession } from './domain/study-session';
import type {
  PreparingSessionResponseDto,
  QuestionReviewDto,
  SessionResponseDto,
} from './dto/session.dto';
import { SessionMapper } from './mappers/session.mapper';
import { SESSION_REPOSITORY } from './repositories/session.repository';
import type { SessionRepository } from './repositories/session.repository';
import { SessionPreparationService } from './session-preparation.service';

@Injectable()
export class SessionsService {
  constructor(
    @Inject(CatalogService) private readonly catalog: CatalogService,
    @Inject(SESSION_REPOSITORY) private readonly repository: SessionRepository,
    @Inject(SessionPreparationService) private readonly preparation: SessionPreparationService,
  ) {}

  createSession(subjectId: string, topicId: string): PreparingSessionResponseDto {
    if (!this.catalog.hasSubject(subjectId)) {
      throw new HttpApiError(404, 'RESOURCE_NOT_FOUND', 'El recurso solicitado no está disponible.');
    }
    if (!this.catalog.hasTopic(topicId)) {
      throw new HttpApiError(404, 'TOPIC_NOT_FOUND', 'El tema solicitado no existe.');
    }
    const prepContext = this.catalog.getPreparationContext(subjectId, topicId);
    if (!prepContext) {
      throw new HttpApiError(400, 'INVALID_REQUEST', 'La solicitud contiene datos inválidos.');
    }

    const sessionId = `ses_${randomUUID()}`;
    const operationId = `op_${randomUUID()}`;
    const session = StudySession.createPreparing({
      id: sessionId,
      subjectId,
      topicId,
      operationId,
      startedAt: new Date().toISOString(),
    });

    this.repository.create(session);

    void this.preparation.startPreparation(sessionId, operationId, {
      subject: prepContext.subject.name,
      topic: prepContext.topic.name,
      phase: 'FUNDAMENTALS',
      learningObjective: prepContext.learningObjective,
      academicContext: {
        sources: prepContext.academicContext.sources.map(source => ({ ...source })),
      },
      narrativeTheme: prepContext.narrativeTheme,
      predefinedNarrative: prepContext.predefinedNarrative,
      questionCount: prepContext.questionCount,
      optionsPerQuestion: prepContext.optionsPerQuestion,
    });

    return { sessionId, status: 'PREPARING' };
  }

  getSession(sessionId: string): SessionResponseDto {
    return SessionMapper.toDto(this.findSession(sessionId));
  }

  submitAnswer(sessionId: string, questionId: string, optionId: string): SessionResponseDto {
    const session = this.findSession(sessionId);
    const expectedVersion = session.version;
    let result = session.submitAnswer(questionId, optionId);

    if (result === 'RECORDED') {
      if (this.repository.update(session, expectedVersion)) return SessionMapper.toDto(session);

      const current = this.findSession(sessionId);
      result = current.getConfirmedResponse(questionId)
        ? 'ANSWER_ALREADY_REGISTERED'
        : 'INVALID_SESSION_STATE';
    }

    switch (result) {
      case 'INVALID_OPTION':
        throw new HttpApiError(400, 'INVALID_REQUEST', 'La solicitud contiene datos inválidos.');
      case 'ANSWER_ALREADY_REGISTERED':
        throw new HttpApiError(409, result, 'Esta pregunta ya fue respondida.');
      case 'INVALID_SESSION_STATE':
        throw this.invalidSessionState();
      case 'INVALID_LEARNING_PATH':
        throw new HttpApiError(500, 'INTERNAL_ERROR', 'Ocurrió un error interno inesperado.');
    }
  }

  advance(sessionId: string, questionId: string): SessionResponseDto {
    const session = this.findSession(sessionId);
    const expectedVersion = session.version;
    const result = session.advance(questionId);
    if (result === 'INVALID_SESSION_STATE') throw this.invalidSessionState();
    if (!this.repository.update(session, expectedVersion)) {
      this.findSession(sessionId);
      throw this.invalidSessionState();
    }
    if (result === 'INCONSISTENT_SESSION') {
      throw new HttpApiError(500, 'INTERNAL_ERROR', 'Ocurrió un error interno inesperado.');
    }
    return SessionMapper.toDto(session);
  }

  getQuestionReview(sessionId: string, questionId: string): QuestionReviewDto {
    const session = this.findSession(sessionId);
    const question = session.learningPath?.questions.find(item => item.id === questionId);
    const response = session.getConfirmedResponse(questionId);
    if (!question || !response) {
      throw new HttpApiError(404, 'RESOURCE_NOT_FOUND', 'El recurso solicitado no está disponible.');
    }
    if (session.status === 'PREPARING' || session.status === 'ERROR') throw this.invalidSessionState();
    return {
      question: SessionMapper.toPublicQuestion(question),
      answer: { ...response.answer },
      feedback: { ...response.feedback },
    };
  }

  private invalidSessionState(): HttpApiError {
    return new HttpApiError(409, 'INVALID_SESSION_STATE', 'La operación no está permitida para la sesión en su estado actual.');
  }

  private findSession(sessionId: string): StudySession {
    const session = this.repository.findById(sessionId);
    if (!session) {
      throw new HttpApiError(404, 'SESSION_NOT_FOUND', 'La sesión solicitada no existe.');
    }
    return session;
  }
}
