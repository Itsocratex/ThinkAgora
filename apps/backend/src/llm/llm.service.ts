import { Inject, Injectable, Logger } from '@nestjs/common';
import { LlmConfig } from './config/llm.config';
import { LLM_PROVIDER } from './interfaces/llm-provider';
import type { LlmAgent, LlmProvider, LlmProviderResponse, LlmRequest, LlmUsage } from './interfaces/llm-provider';
import { LlmBudget } from './llm-budget';
import type { LlmAttemptDiagnostic, LlmDiagnosticFailure, LlmProviderDiagnostics } from './llm-diagnostics';
import { LlmError, normalizeLlmError } from './llm-error';

@Injectable()
export class LlmService {
  private readonly logger = new Logger(LlmService.name);

  constructor(
    @Inject(LLM_PROVIDER) private readonly provider: LlmProvider,
    @Inject(LlmConfig) private readonly config: LlmConfig,
  ) {}

  createBudget(): LlmBudget {
    return new LlmBudget(this.config.executionLimits());
  }

  assertCanGenerate(agent: LlmAgent, budget: LlmBudget): void {
    const { maxOutputTokens } = this.config.forAgent(agent);
    if (!budget.canTake(maxOutputTokens, false)) throw new LlmError('BUDGET_EXHAUSTED');
  }

  async generateStructured<T>(
    request: LlmRequest<T>, budget: LlmBudget, diagnostics?: LlmAttemptDiagnostic[],
  ): Promise<T> {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(request.promptVersion)) {
      throw new LlmError('CONFIGURATION');
    }
    const config = this.config.forAgent(request.agent);

    try {
      return await this.attempt(request, budget, config, false, diagnostics);
    } catch (error) {
      const failure = normalizeLlmError(error);
      if (!failure.retryable || !budget.canTake(config.maxOutputTokens, true)) throw failure;
      return this.attempt(request, budget, config, true, diagnostics);
    }
  }

  private async attempt<T>(
    request: LlmRequest<T>,
    budget: LlmBudget,
    config: ReturnType<LlmConfig['forAgent']>,
    retry: boolean,
    diagnostics?: LlmAttemptDiagnostic[],
  ): Promise<T> {
    const settle = budget.take(config.maxOutputTokens, retry);
    const startedAt = performance.now();
    const timeoutMs = Math.max(1, Math.min(config.timeoutMs, budget.remainingMs()));
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let response: LlmProviderResponse | undefined;
    let usage: LlmUsage | undefined;
    let settled = false;
    let outcome: LlmAttemptDiagnostic['outcome'] = 'OK';
    const providerDiagnostics: LlmProviderDiagnostics | undefined = diagnostics ? {} : undefined;
    let diagnosticFailure: LlmDiagnosticFailure | undefined;

    try {
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const error = new LlmError('TIMEOUT');
          reject(error);
          controller.abort(error);
        }, timeoutMs);
      });
      response = await Promise.race([
        this.provider.generateStructured(request, {
          ...config, timeoutMs, signal: controller.signal, diagnostics: providerDiagnostics,
        }),
        deadline,
      ]);
      const reported = response.usage;
      if (reported && Number.isSafeInteger(reported.inputTokens) && reported.inputTokens >= 0
        && Number.isSafeInteger(reported.outputTokens) && reported.outputTokens >= 0) {
        usage = reported;
      }
      settled = true;
      if (settle(usage)) throw new LlmError('BUDGET_EXHAUSTED');
      if (response.finishReason === 'max_tokens' || response.finishReason === 'refusal'
        || response.finishReason === 'model_context_window_exceeded') {
        diagnosticFailure = { stage: 'completion', reason: response.finishReason };
        throw new LlmError('INVALID_OUTPUT');
      }

      try {
        const output = request.normalizeOutput ? request.normalizeOutput(response.output) : response.output;
        const parsed = await Promise.race([request.schema.safeParseAsync(output), deadline]);
        if (parsed.success && performance.now() - startedAt < timeoutMs) return parsed.data;
        if (diagnostics) {
          diagnosticFailure = parsed.success
            ? { stage: 'zod', reason: 'VALIDATION_TIMEOUT' }
            : {
              stage: 'zod',
              reason: 'SCHEMA_MISMATCH',
              issues: parsed.error.issues.map(issue => ({
                path: issue.path.map(key => typeof key === 'symbol' ? String(key) : key),
                code: issue.code,
                message: issue.message,
              })),
            };
        }
      } catch (error) {
        // A validation error or expired deadline after the response is not a provider failure.
        diagnosticFailure = {
          stage: 'zod',
          reason: error instanceof LlmError && error.code === 'TIMEOUT' ? 'VALIDATION_TIMEOUT' : 'VALIDATION_EXCEPTION',
        };
      }
      if (providerDiagnostics?.parsingFailure) {
        diagnosticFailure = { stage: 'parsing', reason: providerDiagnostics.parsingFailure };
      }
      throw new LlmError('INVALID_OUTPUT');
    } catch (error) {
      const failure = normalizeLlmError(error);
      outcome = failure.code;
      if (diagnostics && !diagnosticFailure) {
        const parsingFailure = providerDiagnostics?.parsingFailure;
        if (failure.code === 'BUDGET_EXHAUSTED') {
          diagnosticFailure = { stage: 'budget', reason: failure.code };
        } else if (parsingFailure) {
          diagnosticFailure = { stage: 'parsing', reason: parsingFailure };
        } else {
          diagnosticFailure = {
            stage: failure.code === 'CONFIGURATION' || failure.code === 'INVALID_SCHEMA' ? 'configuration' : 'provider',
            reason: failure.code,
          };
        }
      }
      throw failure;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      if (!settled) settle();
      if (diagnostics && providerDiagnostics) {
        diagnostics.push({
          agent: request.agent,
          promptVersion: request.promptVersion,
          configuredModel: config.model,
          model: response?.model ?? config.model,
          maxOutputTokens: config.maxOutputTokens,
          timeoutMs,
          latencyMs: Math.round(performance.now() - startedAt),
          retry,
          outcome,
          usage: {
            status: usage ? 'MEASURED' : 'UNKNOWN',
            measured: usage ?? null,
            reservedOutputTokens: config.maxOutputTokens,
            accountedTokens: usage ? usage.inputTokens + usage.outputTokens : config.maxOutputTokens,
          },
          budget: budget.snapshot(),
          provider: providerDiagnostics,
          failure: diagnosticFailure,
        });
      }
      this.logger.log({
        event: 'llm.attempt',
        agent: request.agent,
        promptVersion: request.promptVersion,
        model: response?.model && /^claude-[a-z0-9-]+$/.test(response.model) ? response.model : config.model,
        finishReason: this.finishReason(response?.finishReason),
        latencyMs: Math.round(performance.now() - startedAt),
        inputTokens: usage?.inputTokens,
        outputTokens: usage?.outputTokens,
        outcome,
        retry,
        execution: budget.snapshot(),
      });
    }
  }

  private finishReason(reason?: string): string | undefined {
    const known = ['end_turn', 'max_tokens', 'stop_sequence', 'tool_use', 'pause_turn', 'refusal', 'model_context_window_exceeded'];
    return reason && known.includes(reason) ? reason : undefined;
  }
}
