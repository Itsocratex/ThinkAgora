import { Inject, Injectable, Logger } from '@nestjs/common';
import type {
  LearningPathInput,
  PreparationResult,
} from '../tutoring/graphs/learning-path/learning-path.contracts';
import { TutoringService } from '../tutoring/tutoring.service';
import { toApprovedLearningPath } from './domain/learning-path.types';
import { SESSION_REPOSITORY } from './repositories/session.repository';
import type { SessionRepository } from './repositories/session.repository';

function isRetryableFailure(result: Extract<PreparationResult, { status: 'ERROR' }>): boolean {
  const { code, llmCode } = result.error;
  if (code === 'NOT_CONFIGURED' || code === 'INVALID_INPUT') return false;
  if (code === 'LLM_FAILURE' && (llmCode === 'AUTHENTICATION' || llmCode === 'CONFIGURATION' || llmCode === 'INVALID_SCHEMA')) {
    return false;
  }
  return true;
}

@Injectable()
export class SessionPreparationService {
  private readonly logger = new Logger(SessionPreparationService.name);
  private readonly inflight = new Map<string, Promise<void>>();

  constructor(
    @Inject(SESSION_REPOSITORY) private readonly repository: SessionRepository,
    @Inject(TutoringService) private readonly tutoring: TutoringService,
  ) {}

  startPreparation(
    sessionId: string,
    operationId: string,
    input: LearningPathInput,
  ): Promise<void> {
    const task = Promise.resolve()
      .then(() => this.execute(sessionId, operationId, input))
      .finally(() => {
        if (this.inflight.get(sessionId) === task) {
          this.inflight.delete(sessionId);
        }
      });

    this.inflight.set(sessionId, task);
    return task;
  }

  async waitForPreparation(sessionId: string): Promise<void> {
    await this.inflight.get(sessionId);
  }

  private async execute(
    sessionId: string,
    operationId: string,
    input: LearningPathInput,
  ): Promise<void> {
    let result: PreparationResult;
    try {
      result = await this.tutoring.generateLearningPath(input);
    } catch {
      result = { status: 'ERROR', error: { code: 'ORCHESTRATION_FAILURE' } };
    }

    const current = this.repository.findById(sessionId);
    if (!current || current.status !== 'PREPARING' || current.activeOperation?.id !== operationId) {
      return;
    }

    const expectedVersion = current.version;
    const applied = result.status === 'ERROR'
      ? current.failPreparation(operationId, isRetryableFailure(result))
      : current.approveLearningPath(
        operationId,
        toApprovedLearningPath(result.learningPath, result.status === 'APPROVED' ? result.fallbackTargets : []),
      );

    if (applied && this.repository.update(current, expectedVersion) && result.status === 'EXPERIMENTAL') {
      this.logger.log({
        event: 'learning-path.experimental-published',
        sessionId,
        operationId,
        pedagogicalEvaluation: 'NOT_RUN',
      });
    }
  }
}
