import type { LlmAgent, LlmUsage } from './interfaces/llm-provider';
import type { LlmBudget } from './llm-budget';
import type { LlmErrorCode } from './llm-error';

export interface LlmProviderDiagnostics {
  structuredOutput?: { method: 'functionCalling'; toolName: string; includeRaw: true };
  http?: { status: number; requestId: string | null; bodyText?: string };
  completion?: {
    messageId?: string;
    stopReason?: string;
    stopSequence?: unknown;
    stopDetails?: unknown;
    normalizedFinishReason?: unknown;
  };
  parsingFailure?: 'NO_TOOL_CALL' | 'INVALID_TOOL_ARGUMENTS' | 'PARSED_OUTPUT_MISSING'
    | 'INVALID_HTTP_JSON' | 'RESPONSE_DECODE_ERROR';
}

export interface LlmDiagnosticFailure {
  stage: 'configuration' | 'provider' | 'parsing' | 'completion' | 'zod' | 'budget';
  reason: string;
  issues?: { path: (string | number)[]; code: string; message: string }[];
}

export interface LlmAttemptDiagnostic {
  agent: LlmAgent;
  promptVersion: string;
  model: string;
  configuredModel: string;
  maxOutputTokens: number;
  timeoutMs: number;
  latencyMs: number;
  retry: boolean;
  outcome: 'OK' | LlmErrorCode;
  usage: {
    status: 'MEASURED' | 'UNKNOWN';
    measured: LlmUsage | null;
    reservedOutputTokens: number;
    accountedTokens: number;
  };
  budget: ReturnType<LlmBudget['snapshot']>;
  provider: LlmProviderDiagnostics;
  failure?: LlmDiagnosticFailure;
}
