import type { ZodType } from 'zod';
import type { LlmProviderDiagnostics } from '../llm-diagnostics';

export const LLM_PROVIDER = Symbol('LLM_PROVIDER');

export type LlmAgent = 'tutor' | 'evaluator';

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmRequest<T> {
  agent: LlmAgent;
  promptVersion: string;
  messages: readonly LlmMessage[];
  schema: ZodType<T>;
  structuredOutput?: 'native';
  decodeJsonContainers?: true;
  normalizeOutput?: (output: unknown) => unknown;
  outputContext?: { stage: string; schemaVersion: string; candidateRevision?: number };
}

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface LlmProviderResponse {
  output: unknown;
  model?: string;
  usage?: LlmUsage;
  finishReason?: string;
}

export interface LlmProvider {
  generateStructured<T>(
    request: LlmRequest<T>,
    options: {
      model: string;
      maxOutputTokens: number;
      timeoutMs: number;
      signal: AbortSignal;
      diagnostics?: LlmProviderDiagnostics;
      inspectHttp?: boolean;
    },
  ): Promise<LlmProviderResponse>;
}
