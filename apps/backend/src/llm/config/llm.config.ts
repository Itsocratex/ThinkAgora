import type { LlmAgent } from '../interfaces/llm-provider';
import { LlmError } from '../llm-error';

export const OPENROUTER_MODEL = 'anthropic/claude-sonnet-4.6:floor';

export class LlmConfig {
  constructor(private readonly env: Readonly<Record<string, string | undefined>> = process.env) {}

  forAgent(agent: LlmAgent) {
    if (agent !== 'tutor' && agent !== 'evaluator') throw new LlmError('CONFIGURATION');
    const prefix = agent === 'tutor' ? 'LLM_TUTOR' : 'LLM_EVALUATOR';
    const model = this.env[`${prefix}_MODEL`]?.trim();
    if (!model || (model !== OPENROUTER_MODEL && !/^claude-[a-z0-9-]+$/.test(model))) throw new LlmError('CONFIGURATION');

    return {
      model,
      maxOutputTokens: this.positiveInteger(`${prefix}_MAX_OUTPUT_TOKENS`),
      timeoutMs: this.positiveInteger(`${prefix}_TIMEOUT_MS`, 30_000),
    };
  }

  executionLimits() {
    return {
      timeoutMs: this.positiveInteger('LLM_EXECUTION_TIMEOUT_MS', 90_000, 240_000),
      maxTokens: this.positiveInteger('LLM_EXECUTION_MAX_TOKENS'),
    };
  }

  anthropicKey(): string {
    const key = this.env.ANTHROPIC_API_KEY?.trim();
    if (!key) throw new LlmError('CONFIGURATION');
    return key;
  }

  private positiveInteger(name: string, fallback?: number, max = Number.MAX_SAFE_INTEGER): number {
    const raw = this.env[name]?.trim();
    const value = raw ? Number(raw) : fallback;
    if (value === undefined || !Number.isSafeInteger(value) || value <= 0 || value > max) {
      throw new LlmError('CONFIGURATION');
    }
    return value;
  }
}
