const MESSAGES = {
  CONFIGURATION: 'LLM configuration is missing or invalid.',
  INVALID_SCHEMA: 'The schema cannot be used for structured output.',
  INVALID_OUTPUT: 'The provider returned invalid structured output.',
  AUTHENTICATION: 'The provider could not authenticate the request.',
  RATE_LIMIT: 'The provider rate limit was reached.',
  TIMEOUT: 'The provider call timed out.',
  TRANSIENT: 'The provider is temporarily unavailable.',
  PROVIDER: 'The provider rejected or failed the request.',
  BUDGET_EXHAUSTED: 'The execution budget has been exhausted.',
} as const;

export type LlmErrorCode = keyof typeof MESSAGES;

export class LlmError extends Error {
  constructor(readonly code: LlmErrorCode) {
    super(MESSAGES[code]);
    this.name = 'LlmError';
  }

  get retryable(): boolean {
    return this.code === 'RATE_LIMIT' || this.code === 'TIMEOUT' || this.code === 'TRANSIENT';
  }
}

const TRANSIENT_PROVIDER_STATUSES = new Set([409, 500, 502, 503, 504, 529]);

/** Map SDK errors without retaining the provider message, request or response. */
export function normalizeLlmError(error: unknown): LlmError {
  if (error instanceof LlmError) return error;
  if (typeof error !== 'object' || error === null) return new LlmError('PROVIDER');

  const failure = error as { status?: number; name?: string };
  if (failure.status === 401 || failure.status === 403) return new LlmError('AUTHENTICATION');
  if (failure.status === 429) return new LlmError('RATE_LIMIT');
  if (failure.status === 408 || failure.name === 'APIConnectionTimeoutError' || failure.name === 'TimeoutError') {
    return new LlmError('TIMEOUT');
  }
  if (TRANSIENT_PROVIDER_STATUSES.has(failure.status ?? 0) || failure.name === 'APIConnectionError') {
    return new LlmError('TRANSIENT');
  }
  return new LlmError('PROVIDER');
}
