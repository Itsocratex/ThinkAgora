import { z } from 'zod';
import type { ZodType } from 'zod';
import type { LlmAgent, LlmUsage } from './interfaces/llm-provider';
import type { LlmBudget } from './llm-budget';
import type { LlmErrorCode } from './llm-error';

export interface LlmProviderDiagnostics {
  structuredOutput?: { method: 'functionCalling'; toolName: string; includeRaw: true };
  http?: { status: number; requestId: string | null };
  completion?: {
    messageId?: string;
    stopReason?: string;
  };
  parsingFailure?: 'NO_TOOL_CALL' | 'INVALID_TOOL_ARGUMENTS' | 'PARSED_OUTPUT_MISSING'
    | 'INVALID_HTTP_JSON' | 'RESPONSE_DECODE_ERROR';
}

export interface LlmDiagnosticFailure {
  stage: 'configuration' | 'provider' | 'parsing' | 'completion' | 'zod' | 'cross_checks' | 'budget';
  reason: string;
  issues?: { path: (string | number)[]; code: string }[];
}

export interface LlmAttemptDiagnostic {
  executionId: string;
  attempt: number;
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

export function knownFinishReason(reason: unknown): string | undefined {
  const known = ['end_turn', 'max_tokens', 'stop_sequence', 'tool_use', 'pause_turn', 'refusal', 'model_context_window_exceeded'];
  return typeof reason === 'string' && known.includes(reason) ? reason : undefined;
}

export function validationFailure(schema: ZodType, error: z.ZodError): LlmDiagnosticFailure {
  const fields = new Set<string>();
  try {
    JSON.stringify(z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }), (key, value: unknown) => {
      if (key === 'properties' && value && typeof value === 'object') {
        for (const field of Object.keys(value)) fields.add(field);
      }
      return value;
    });
  } catch {
    // Unknown field names are masked even when the schema cannot be converted.
    fields.clear();
  }

  const crossChecks = error.issues.length > 0
    && error.issues.every(issue => issue.code === 'custom' && issue.params?.reportCrossCheck === true);
  return {
    stage: crossChecks ? 'cross_checks' : 'zod',
    reason: crossChecks ? 'INCONSISTENT_EVALUATION_REPORT' : 'SCHEMA_MISMATCH',
    issues: error.issues.slice(0, 20).map(({ path, code }) => ({
      path: path.slice(0, 12).map(segment => {
        if (typeof segment === 'number' && Number.isSafeInteger(segment) && segment >= 0) return segment;
        return typeof segment === 'string' && fields.has(segment) ? segment : '[redacted]';
      }),
      code,
    })),
  };
}
