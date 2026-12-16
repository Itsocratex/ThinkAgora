import type { LlmProvider, LlmProviderResponse, LlmRequest } from '../interfaces/llm-provider';

type GenerateOptions = Parameters<LlmProvider['generateStructured']>[1];
type MockResponse = (request: LlmRequest<unknown>, options: GenerateOptions) =>
  LlmProviderResponse | Promise<LlmProviderResponse>;

export class MockLlmProvider implements LlmProvider {
  constructor(private readonly respond: MockResponse) {}

  async generateStructured<T>(
    request: LlmRequest<T>,
    options: GenerateOptions,
  ): Promise<LlmProviderResponse> {
    return this.respond(request, options);
  }
}
