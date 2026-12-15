import type { StudySession } from '../domain/study-session';

export const SESSION_REPOSITORY = Symbol('SESSION_REPOSITORY');

export interface SessionRepository {
  create(session: StudySession): StudySession;
  findById(sessionId: string): StudySession | null;
  update(session: StudySession, expectedVersion: number): boolean;
  delete(sessionId: string): boolean;
}
