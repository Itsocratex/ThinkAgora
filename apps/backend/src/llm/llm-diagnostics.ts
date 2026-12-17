import { z } from 'zod';
import type { ZodType } from 'zod';
import type { LlmAgent, LlmUsage } from './interfaces/llm-provider';
import type { LlmBudget } from './llm-budget';
import type { LlmErrorCode } from './llm-error';

export interface LlmProviderDiagnostics {
  structuredOutput?: ({ method: 'functionCalling'; toolName: string } | { method: 'jsonSchema' }) & { includeRaw: true };
  http?: { status: number; requestId: string | null };
  completion?: {
    messageId?: string;
    stopReason?: string;
  };
  parsingFailure?: 'NO_TOOL_CALL' | 'INVALID_TOOL_ARGUMENTS' | 'PARSED_OUTPUT_MISSING'
    | 'INVALID_HTTP_JSON' | 'RESPONSE_DECODE_ERROR' | 'INVALID_STRUCTURED_JSON';
}

export interface LlmDiagnosticFailure {
  stage: 'configuration' | 'provider' | 'parsing' | 'completion' | 'zod' | 'cross_checks' | 'budget';
  reason: string;
  issues?: {
    path: (string | number)[]; code: string; expected?: string; received?: string;
    missing?: true; serializedJson?: 'array' | 'object';
  }[];
}

function valueType(value: unknown): string {
  if (value === null) return 'null';
  return Array.isArray(value) ? 'array' : typeof value;
}

function jsonAppearance(value: unknown): 'array' | 'object' | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (text.startsWith('{') && text.endsWith('}')) return 'object';
  if (text.startsWith('[') && text.endsWith(']')) return 'array';
}

export function normalizeJsonContainers(schema: ZodType, value: unknown, onDecode?: () => void): unknown {
  const expected = schema instanceof z.ZodArray ? 'array' : schema instanceof z.ZodObject ? 'object' : undefined;
  if (typeof value === 'string' && expected && jsonAppearance(value) === expected) {
    try { value = JSON.parse(value); } catch { return value; }
    onDecode?.();
  }
  if (schema instanceof z.ZodArray && Array.isArray(value)) {
    return value.map(item => normalizeJsonContainers(schema.element as ZodType, item, onDecode));
  }
  if (schema instanceof z.ZodObject && valueType(value) === 'object') {
    return Object.fromEntries(Object.entries(value as object).map(([key, item]) => [
      key, Object.hasOwn(schema.shape, key) ? normalizeJsonContainers(schema.shape[key], item, onDecode) : item,
    ]));
  }
  return value;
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

export function schemaFields(schema: ZodType): Set<string> {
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

  return fields;
}

export function outputSkeleton(schema: ZodType, output: unknown) {
  const fields = schemaFields(schema);
  let remaining = 120;
  function describe(value: unknown, depth: number): Record<string, unknown> {
    const type = valueType(value);
    const serializedJson = jsonAppearance(value);
    if (depth === 0) return { type };
    if (Array.isArray(value)) {
      return { type, length: value.length, items: value.slice(0, 8).filter(() => remaining-- > 0)
        .map(item => describe(item, depth - 1)) };
    }
    if (type === 'object') {
      const entries = Object.entries(value as object);
      const known = entries.filter(([key]) => fields.has(key));
      return { type, unknownProperties: entries.length - known.length, fields: Object.fromEntries(
        known.filter(() => remaining-- > 0).map(([key, item]) => [key, describe(item, depth - 1)]),
      ) };
    }
    return { type, ...(serializedJson ? { serializedJson } : {}) };
  }
  return describe(output, 7);
}

export function validationFailure(schema: ZodType, error: z.ZodError, output?: unknown): LlmDiagnosticFailure {
  const fields = schemaFields(schema);
  const crossChecks = error.issues.length > 0
    && error.issues.every(issue => issue.code === 'custom' && issue.params?.reportCrossCheck === true);
  return {
    stage: crossChecks ? 'cross_checks' : 'zod',
    reason: crossChecks ? 'INCONSISTENT_EVALUATION_REPORT' : 'SCHEMA_MISMATCH',
    issues: error.issues.slice(0, 20).map(issue => {
      const { path, code } = issue;
      const value = path.reduce<unknown>((current, key) =>
        current && typeof current === 'object' && Object.hasOwn(current, key)
          ? (current as Record<PropertyKey, unknown>)[key] : undefined, output);
      const appearance = jsonAppearance(value);
      return {
        path: path.slice(0, 12).map(segment => {
          if (typeof segment === 'number' && Number.isSafeInteger(segment) && segment >= 0) return segment;
          return typeof segment === 'string' && fields.has(segment) ? segment : '[redacted]';
        }),
        code,
        ...(code === 'invalid_type' ? {
          expected: issue.expected, received: valueType(value),
          ...(value === undefined && path.length ? { missing: true as const } : {}),
        } : {}),
        ...(appearance ? { serializedJson: appearance } : {}),
      };
    }),
  };
}
