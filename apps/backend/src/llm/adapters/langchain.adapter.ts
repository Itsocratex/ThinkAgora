import { Inject, Injectable } from '@nestjs/common';
import { ChatAnthropic } from '@langchain/anthropic';
import { isAIMessage } from '@langchain/core/messages';
import { AsyncLocalStorageProviderSingleton } from '@langchain/core/singletons';
import { z } from 'zod';
import { LlmConfig } from '../config/llm.config';
import { knownFinishReason } from '../llm-diagnostics';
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
    const { diagnostics, inspectHttp } = options;
    const mechanism = request.structuredOutput === 'native'
      ? { method: 'jsonSchema', includeRaw: true } as const
      : LangChainAdapter.structuredOutput;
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
    let validHttpJson: boolean | undefined;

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
          fetch: diagnostics && inspectHttp ? async (input, init) => {
            const response = await globalThis.fetch(input, init);
            const requestId = response.headers.get('request-id');
            diagnostics.http = { status: response.status, requestId: /^req_[a-zA-Z0-9_-]{1,120}$/.test(requestId ?? '') ? requestId : null };
            if (response.ok) {
              try {
                await response.clone().json();
                validHttpJson = true;
              } catch (error) {
                if (error instanceof SyntaxError) validHttpJson = false;
              }
            }
            return response;
          } : undefined,
        },
      });
      const requestMessages = request.messages.map(({ role, content }) => ({ role, content }));
      const { raw, parsed } = await AsyncLocalStorageProviderSingleton.runWithConfig(
        { callbacks: [] },
        () => model.withStructuredOutput(schema, {
          ...(mechanism.method === 'functionCalling' ? { name: mechanism.toolName } : {}),
          method: mechanism.method, includeRaw: mechanism.includeRaw,
        })
          .invoke(requestMessages, { signal: options.signal, callbacks: [] }),
      );
      const usage = isAIMessage(raw) ? raw.usage_metadata : undefined;
      const metadata = raw.response_metadata as { model?: unknown; stop_reason?: string };
      let output: unknown = parsed;
      let nativeParsingFailed = false;
      if (mechanism.method === 'jsonSchema' && isAIMessage(raw)) {
        const text = typeof raw.content === 'string' ? raw.content
          : raw.content.flatMap(block => block.type === 'text' && typeof block.text === 'string' ? [block.text] : []).join('');
        // Read only native output text. LangChain's parser can repair incomplete JSON.
        try { output = JSON.parse(text); } catch {
          output = text || undefined;
          nativeParsingFailed = true;
        }
      }
      if (diagnostics) {
        diagnostics.completion = {
          messageId: raw.id && /^msg_[a-zA-Z0-9_-]{1,120}$/.test(raw.id) ? raw.id : undefined,
          stopReason: knownFinishReason(metadata.stop_reason),
        };
        if (nativeParsingFailed) {
          diagnostics.parsingFailure = 'INVALID_STRUCTURED_JSON';
        } else if (parsed == null && mechanism.method === 'functionCalling') {
          const toolCall = isAIMessage(raw) ? raw.tool_calls?.[0] : undefined;
          diagnostics.parsingFailure = toolCall ? 'PARSED_OUTPUT_MISSING' : 'NO_TOOL_CALL';
          if (isAIMessage(raw) && raw.invalid_tool_calls?.length) {
            diagnostics.parsingFailure = 'INVALID_TOOL_ARGUMENTS';
          }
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
        output,
        usage: usage && { inputTokens: usage.input_tokens, outputTokens: usage.output_tokens },
        model: typeof metadata.model === 'string' ? metadata.model : options.model,
        finishReason: typeof metadata.stop_reason === 'string'
          ? metadata.stop_reason
          : undefined,
      };
    } catch (error) {
      const failure = normalizeLlmError(error);
      if (diagnostics && validHttpJson !== undefined && failure.code !== 'TIMEOUT') {
        diagnostics.parsingFailure = validHttpJson ? 'RESPONSE_DECODE_ERROR' : 'INVALID_HTTP_JSON';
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
