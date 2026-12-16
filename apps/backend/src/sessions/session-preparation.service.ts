import { Inject, Injectable, Logger } from '@nestjs/common';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  LearningPathInput,
  PreparationResult,
} from '../tutoring/graphs/learning-path/learning-path.contracts';
import { TutoringService } from '../tutoring/tutoring.service';
import { toApprovedLearningPath } from './domain/learning-path.types';
import { SESSION_REPOSITORY } from './repositories/session.repository';
import type { SessionRepository } from './repositories/session.repository';

const generatedSessionsDirectory = join(__dirname, '..', '..', '.artifacts', 'generated-sessions');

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
    const operation = current?.activeOperation;
    if (!current || current.status !== 'PREPARING' || operation?.id !== operationId) {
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
      try {
        const artifact = {
          sessionId,
          preparationStartedAt: operation.startedAt,
          publishedAt: new Date().toISOString(),
          topic: input.topic,
          learningObjective: input.learningObjective,
          model: result.generation?.model ?? null,
          promptVersion: result.generation?.promptVersion ?? null,
          pedagogicalEvaluation: 'NOT_RUN',
          metrics: result.metrics,
          ...result.learningPath,
        };
        await mkdir(generatedSessionsDirectory, { recursive: true, mode: 0o700 });
        await writeFile(join(generatedSessionsDirectory, `${sessionId}.json`),
          `${JSON.stringify(artifact, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
      } catch {
        this.logger.warn({ event: 'learning-path.experimental-artifact-write-failed', sessionId });
      }
    }
  }
}
