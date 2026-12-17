import { randomUUID } from 'node:crypto';
import { LlmError } from './llm-error';
import type { LlmUsage } from './interfaces/llm-provider';
import type { InvalidOutputAttempt } from './invalid-output-artifact';

const MAX_CALLS = 4;
const MAX_RETRIES = 1;

export class LlmBudget {
  readonly executionId = randomUUID();
  private readonly startedAt = performance.now();
  private calls = 0;
  private retries = 0;
  private accountedTokens = 0;
  private reservedTokens = 0;
  private inputTokens = 0;
  private outputTokens = 0;
  private attemptsWithoutUsage = 0;
  private structuralRecovery = false;
  private verification: { timeoutMs: number; maxOutputTokens: number } | undefined;

  readonly attempts?: Record<string, unknown>[];
  readonly invalidOutputs?: InvalidOutputAttempt[];
  readonly protectedSources: readonly string[];

  constructor(
    private readonly limits: { timeoutMs: number; maxTokens: number },
    captureAttempts = false,
    invalidOutputSources?: readonly string[],
  ) {
    if (captureAttempts) this.attempts = [];
    if (invalidOutputSources && process.env.NODE_ENV !== 'production') this.invalidOutputs = [];
    this.protectedSources = this.invalidOutputs ? invalidOutputSources ?? [] : [];
  }

  remainingMs(): number {
    return Math.max(0, Math.floor(this.limits.timeoutMs - (performance.now() - this.startedAt)));
  }

  availableMs(): number {
    return this.remainingMs() - (this.verification?.timeoutMs ?? 0);
  }

  allowStructuralRecovery(): void {
    this.structuralRecovery = true;
  }

  async withVerificationReserve<T>(
    verification: { timeoutMs: number; maxOutputTokens: number }, correctionTokens: number, correct: () => Promise<T>,
  ): Promise<T> {
    if (this.verification || this.calls + 2 > this.maxCalls()) throw new LlmError('BUDGET_EXHAUSTED');
    this.verification = verification;
    try {
      if (!this.canTake(correctionTokens, false)) throw new LlmError('BUDGET_EXHAUSTED');
      return await correct();
    } finally {
      this.verification = undefined;
    }
  }

  private maxCalls(): number {
    return MAX_CALLS + Number(this.structuralRecovery);
  }

  canTake(maxOutputTokens: number, retry: boolean): boolean {
    return this.availableMs() > 0
      && (retry ? this.retries < MAX_RETRIES : this.calls < this.maxCalls())
      && maxOutputTokens <= this.limits.maxTokens - this.accountedTokens - this.reservedTokens
        - (this.verification?.maxOutputTokens ?? 0);
  }

  take(maxOutputTokens: number, retry: boolean): (usage?: LlmUsage) => boolean {
    if (!this.canTake(maxOutputTokens, retry)) throw new LlmError('BUDGET_EXHAUSTED');

    if (retry) this.retries++;
    else this.calls++;
    this.reservedTokens += maxOutputTokens;

    return (usage) => {
      this.reservedTokens -= maxOutputTokens;
      if (usage) {
        this.inputTokens += usage.inputTokens;
        this.outputTokens += usage.outputTokens;
        this.accountedTokens += usage.inputTokens + usage.outputTokens;
      } else {
        this.attemptsWithoutUsage++;
        this.accountedTokens += maxOutputTokens;
      }
      return this.accountedTokens > this.limits.maxTokens;
    };
  }

  snapshot() {
    return {
      calls: this.calls,
      retries: this.retries,
      inputTokens: this.inputTokens,
      outputTokens: this.outputTokens,
      accountedTokens: this.accountedTokens,
      attemptsWithoutUsage: this.attemptsWithoutUsage,
      remainingMs: this.remainingMs(),
      elapsedMs: Math.round(performance.now() - this.startedAt),
    };
  }
}
