import { Module } from '@nestjs/common';
import { LangChainAdapter } from './adapters/langchain.adapter';
import { LlmConfig } from './config/llm.config';
import { LLM_PROVIDER } from './interfaces/llm-provider';
import { LlmService } from './llm.service';

@Module({
  providers: [
    { provide: LlmConfig, useFactory: () => new LlmConfig() },
    { provide: LLM_PROVIDER, useClass: LangChainAdapter },
    LlmService,
  ],
  exports: [LlmService],
})
export class LlmModule {}
