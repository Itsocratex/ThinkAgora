import { Inject, Injectable } from '@nestjs/common';
import { ChatAnthropic } from '@langchain/anthropic';
import { isAIMessage } from '@langchain/core/messages';
import { AsyncLocalStorageProviderSingleton } from '@langchain/core/singletons';
import { z } from 'zod';
import { LlmConfig } from '../config/llm.config';
import type { LlmProvider, LlmProviderResponse, LlmRequest } from '../interfaces/llm-provider';
import { LlmError, normalizeLlmError } from '../llm-error';

@Injectable()
export class LangChainAdapter implements LlmProvider {
  private static readonly structuredOutput = {
    method: 'functionCalling',
    toolName: 'structured_response',
    includeRaw: true,
  } as const;
  constructor(@Inject(LlmConfig) private readonly config: LlmConfig) {}

  async generateStructured<T>(
    request: LlmRequest<T>,
    options: Parameters<LlmProvider['generateStructured']>[1],
  ): Promise<LlmProviderResponse> {
    const { diagnostics } = options;
    const mechanism = LangChainAdapter.structuredOutput;
    if (diagnostics) diagnostics.structuredOutput = mechanism;

    let schema: Record<string, unknown>;
    try {
      // Pass only the JSON Schema fields. Zod validates once, in LlmService.
      schema = { ...z.toJSONSchema(request.schema, { io: 'input' }) };
    } catch {
      throw new LlmError('INVALID_SCHEMA');
    }
    if (schema.type !== 'object') throw new LlmError('INVALID_SCHEMA');
    this.ensureTracingDisabled();
    const apiKey = this.config.anthropicKey();

    try {
      const model = new ChatAnthropic({
        model: options.model,
        apiKey,
        maxTokens: options.maxOutputTokens,
        maxRetries: 0,
        clientOptions: {
          maxRetries: 0,
          timeout: options.timeoutMs,
          baseURL: 'https://api.anthropic.com',
          fetch: diagnostics ? async (input, init) => {
            const response = await globalThis.fetch(input, init);
            const http = { status: response.status, requestId: response.headers.get('request-id') };
            diagnostics.http = http;
            try {
              const bodyText = await response.clone().text();
              diagnostics.http = {
                ...http,
                bodyText: apiKey.length ? bodyText.replaceAll(apiKey, '[REDACTED]') : bodyText,
              };
            } catch {
              // The body may be unavailable if the same request has reached its deadline.
            }
            return response;
          } : undefined,
        },
      });
      const requestMessages = request.messages.map(({ role, content }) => ({ role, content }));
      const { raw, parsed } = await AsyncLocalStorageProviderSingleton.runWithConfig(
        { callbacks: [] },
        () => model.withStructuredOutput(schema, {
          name: mechanism.toolName, method: mechanism.method, includeRaw: mechanism.includeRaw,
        })
          .invoke(requestMessages, { signal: options.signal, callbacks: [] }),
      );
      const usage = isAIMessage(raw) ? raw.usage_metadata : undefined;
      const metadata = raw.response_metadata as {
        model?: unknown; stop_reason?: string; stop_sequence?: unknown; stop_details?: unknown; finish_reason?: unknown;
      };
      if (diagnostics) {
        diagnostics.completion = {
          messageId: raw.id,
          stopReason: metadata.stop_reason,
          stopSequence: metadata.stop_sequence,
          stopDetails: metadata.stop_details,
          normalizedFinishReason: metadata.finish_reason,
        };
        if (parsed == null) {
          const toolCall = isAIMessage(raw) ? raw.tool_calls?.[0] : undefined;
          diagnostics.parsingFailure = toolCall ? 'PARSED_OUTPUT_MISSING' : 'NO_TOOL_CALL';
          if (typeof toolCall?.args === 'string') {
            try {
              JSON.parse(toolCall.args);
            } catch {
              diagnostics.parsingFailure = 'INVALID_TOOL_ARGUMENTS';
            }
          }
        }
      }
      return {
        output: parsed,
        usage: usage && { inputTokens: usage.input_tokens, outputTokens: usage.output_tokens },
        model: typeof metadata.model === 'string' ? metadata.model : options.model,
        finishReason: typeof metadata.stop_reason === 'string'
          ? metadata.stop_reason
          : undefined,
      };
    } catch (error) {
      const failure = normalizeLlmError(error);
      const http = diagnostics?.http;
      if (diagnostics && http?.bodyText !== undefined && http.status >= 200 && http.status < 300
        && failure.code !== 'TIMEOUT') {
        try {
          JSON.parse(http.bodyText);
          diagnostics.parsingFailure = 'RESPONSE_DECODE_ERROR';
        } catch {
          diagnostics.parsingFailure = 'INVALID_HTTP_JSON';
        }
      }
      throw failure;
    }
  }

  private ensureTracingDisabled(): void {
    if (process.env.LANGCHAIN_TRACING
      || process.env.LANGSMITH_TRACING?.toLowerCase() === 'true'
      || process.env.LANGCHAIN_TRACING_V2?.toLowerCase() === 'true') {
      throw new LlmError('CONFIGURATION');
    }
  }
}
