import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { CatalogService } from '../catalog/catalog.service';
import { HttpApiError } from '../http/http-api-error';
import { StudySession } from './domain/study-session';
import type {
  PreparingSessionResponseDto,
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
      questionCount: prepContext.questionCount,
      optionsPerQuestion: prepContext.optionsPerQuestion,
    });

    return { sessionId, status: 'PREPARING' };
  }

  getSession(sessionId: string): SessionResponseDto {
    const session = this.repository.findById(sessionId);
    if (!session) {
      throw new HttpApiError(404, 'SESSION_NOT_FOUND', 'La sesión solicitada no existe.');
    }
    return SessionMapper.toDto(session);
  }
}
