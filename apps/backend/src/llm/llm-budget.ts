import { randomUUID } from 'node:crypto';
import { LlmError } from './llm-error';
import type { LlmUsage } from './interfaces/llm-provider';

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

  readonly attempts?: Record<string, unknown>[];

  constructor(private readonly limits: { timeoutMs: number; maxTokens: number }, captureAttempts = false) {
    if (captureAttempts) this.attempts = [];
  }

  remainingMs(): number {
    return Math.max(0, Math.floor(this.limits.timeoutMs - (performance.now() - this.startedAt)));
  }


  canTake(maxOutputTokens: number, retry: boolean): boolean {
    return this.remainingMs() > 0
      && (retry ? this.retries < MAX_RETRIES : this.calls < MAX_CALLS)
      && maxOutputTokens <= this.limits.maxTokens - this.accountedTokens - this.reservedTokens;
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
