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
  constructor(@Inject(LlmConfig) private readonly config: LlmConfig) {}

  async generateStructured<T>(
    request: LlmRequest<T>,
    options: Parameters<LlmProvider['generateStructured']>[1],
  ): Promise<LlmProviderResponse> {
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
        clientOptions: { maxRetries: 0, timeout: options.timeoutMs, baseURL: 'https://api.anthropic.com' },
      });
      const requestMessages = request.messages.map(({ role, content }) => ({ role, content }));
      const { raw, parsed } = await AsyncLocalStorageProviderSingleton.runWithConfig(
        { callbacks: [] },
        () => model.withStructuredOutput(schema, { name: 'structured_response', includeRaw: true })
          .invoke(requestMessages, { signal: options.signal, callbacks: [] }),
      );
      const usage = isAIMessage(raw) ? raw.usage_metadata : undefined;
      const metadata = raw.response_metadata as { model?: unknown; stop_reason?: unknown };
      return {
        output: parsed,
        usage: usage && { inputTokens: usage.input_tokens, outputTokens: usage.output_tokens },
        model: typeof metadata.model === 'string' ? metadata.model : options.model,
        finishReason: typeof metadata.stop_reason === 'string'
          ? metadata.stop_reason
          : undefined,
      };
    } catch (error) {
      throw normalizeLlmError(error);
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
