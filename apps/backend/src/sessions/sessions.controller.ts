import { Inject, Injectable } from '@nestjs/common';
import { HttpApiError } from '../http/http-api-error';
import { createSessionRequestSchema } from './dto/session.dto';
import type {
  PreparingSessionResponseDto,
  SessionResponseDto,
} from './dto/session.dto';
import { SessionsService } from './sessions.service';

@Injectable()
export class SessionsController {
  constructor(@Inject(SessionsService) private readonly sessions: SessionsService) {}

  createSession(rawBody: unknown): PreparingSessionResponseDto {
    const parsed = createSessionRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new HttpApiError(400, 'INVALID_REQUEST', 'La solicitud contiene datos inválidos.');
    }
    return this.sessions.createSession(parsed.data.subjectId, parsed.data.topicId);
  }

  getSession(sessionId: string): SessionResponseDto {
    if (!sessionId || sessionId.trim().length === 0) {
      throw new HttpApiError(400, 'INVALID_REQUEST', 'La solicitud contiene datos inválidos.');
    }
    return this.sessions.getSession(sessionId);
  }
}
