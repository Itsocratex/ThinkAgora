import { Injectable } from '@nestjs/common';
import { StudySession } from '../domain/study-session';
import type { StudySessionState } from '../domain/study-session';
import type { SessionRepository } from './session.repository';

@Injectable()
export class InMemorySessionRepository implements SessionRepository {
  private readonly store = new Map<string, StudySessionState>();

  create(session: StudySession): StudySession {
    const snapshot = session.snapshot();
    if (this.store.has(snapshot.id)) {
      throw new Error(`Session ${snapshot.id} already exists.`);
    }
    this.store.set(snapshot.id, snapshot);
    return StudySession.fromSnapshot(snapshot);
  }

  findById(sessionId: string): StudySession | null {
    const snapshot = this.store.get(sessionId);
    return snapshot ? StudySession.fromSnapshot(snapshot) : null;
  }

  update(session: StudySession, expectedVersion: number): boolean {
    const existing = this.store.get(session.id);
    if (!existing || existing.version !== expectedVersion) {
      return false;
    }
    const next = session.snapshot();
    next.version = expectedVersion + 1;
    this.store.set(session.id, next);
    return true;
  }

  delete(sessionId: string): boolean {
    return this.store.delete(sessionId);
  }
}
