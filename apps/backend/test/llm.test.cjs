require('reflect-metadata');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Logger } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const { Test } = require('@nestjs/testing');
const { z } = require('zod');
const { AppModule } = require('../dist/app.module.js');
const { LangChainAdapter } = require('../dist/llm/adapters/langchain.adapter.js');
const { MockLlmProvider } = require('../dist/llm/adapters/mock-llm.provider.js');
const { LlmConfig } = require('../dist/llm/config/llm.config.js');
const { LLM_PROVIDER } = require('../dist/llm/interfaces/llm-provider.js');
const { LlmModule } = require('../dist/llm/llm.module.js');
const { LlmService } = require('../dist/llm/llm.service.js');

const environment = {
  LLM_TUTOR_MODEL: 'claude-tutor-test',
  LLM_TUTOR_MAX_OUTPUT_TOKENS: '100',
  LLM_TUTOR_TIMEOUT_MS: '500',
  LLM_EVALUATOR_MODEL: 'claude-evaluator-test',
  LLM_EVALUATOR_MAX_OUTPUT_TOKENS: '50',
  LLM_EVALUATOR_TIMEOUT_MS: '200',
  LLM_EXECUTION_MAX_TOKENS: '1000',
};
const request = {
  agent: 'tutor',
  promptVersion: 'test-v1',
  messages: [{ role: 'user', content: 'test-academic-context' }],
  schema: z.object({ answer: z.number().int() }),
};
const response = {
  output: { answer: 42 },
  model: 'claude-effective-test',
  usage: { inputTokens: 12, outputTokens: 7 },
  finishReason: 'tool_use',
};

function createService(context, respond, override = {}) {
  context.mock.method(Logger.prototype, 'log', () => {});
  const provider = new MockLlmProvider(respond);
  return new LlmService(provider, new LlmConfig({ ...environment, ...override }));
}

test('Nest loads the real provider without creating a client or requiring credentials', async () => {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
  try {
    assert.ok(app.get(LlmService) instanceof LlmService);
    assert.ok(app.get(LLM_PROVIDER) instanceof LangChainAdapter);
  } finally {
    await app.close();
  }
});

test('Nest replaces the adapter by token and validates structured output with Zod', async () => {
  const mock = new MockLlmProvider(() => response);
  const module = await Test.createTestingModule({ imports: [LlmModule] })
    .overrideProvider(LLM_PROVIDER).useValue(mock)
    .overrideProvider(LlmConfig).useValue(new LlmConfig(environment))
    .compile();
  try {
    const service = module.get(LlmService);
    assert.equal(module.get(LLM_PROVIDER), mock);
    const schema = z.object({ answer: z.number().transform(value => String(value)) });
    assert.deepEqual(await service.generateStructured({ ...request, schema }, service.createBudget()), { answer: '42' });
  } finally {
    await module.close();
  }
});

test('logs normalized metadata without the academic input, output, or provider error body', async (context) => {
  const entries = [];
  let calls = 0;
  const provider = new MockLlmProvider(() => {
    if (calls++ === 0) throw Object.assign(new Error('secret-provider-body'), { status: 529 });
    return response;
  });
  context.mock.method(Logger.prototype, 'log', entry => entries.push(entry));
  const service = new LlmService(provider, new LlmConfig(environment));
  const budget = service.createBudget();
  assert.deepEqual(await service.generateStructured(request, budget), response.output);
  assert.deepEqual(entries.map(item => item.outcome), ['TRANSIENT', 'OK']);
  assert.equal(entries[1].model, response.model);
  assert.equal(entries[1].promptVersion, request.promptVersion);
  assert.equal(entries[1].finishReason, 'tool_use');
  assert.equal(entries[1].inputTokens, 12);
  assert.equal(entries[1].outputTokens, 7);
  assert.equal(entries[1].retry, true);
  assert.ok(entries[1].latencyMs >= 0 && entries[1].execution.elapsedMs >= 0);
  assert.doesNotMatch(JSON.stringify(entries), /test-academic-context|secret-provider-body|"answer"/);
});

test('invalid output and truncated responses are never retried and still count usage', async (context) => {
  const results = [
    { ...response, output: { answer: 'invalid' } },
    { ...response, finishReason: 'max_tokens' },
  ];
  const service = createService(context, () => results.shift());
  const budget = service.createBudget();
  for (let attempt = 0; attempt < 2; attempt++) {
    await assert.rejects(service.generateStructured(request, budget), { code: 'INVALID_OUTPUT' });
  }
  assert.equal(budget.snapshot().calls, 2);
  assert.equal(budget.snapshot().retries, 0);
  assert.equal(budget.snapshot().accountedTokens, 38);
});

test('the per-call timeout aborts the provider and at most one retry is allowed', async (context) => {
  const signals = [];
  const service = createService(context, (_, { signal }) => {
    signals.push(signal);
    return new Promise(() => {});
  }, { LLM_TUTOR_TIMEOUT_MS: '15' });
  const budget = service.createBudget();
  await assert.rejects(service.generateStructured(request, budget), { code: 'TIMEOUT' });
  assert.equal(signals.length, 2);
  assert.ok(signals.every(signal => signal.aborted));
  assert.equal(budget.snapshot().retries, 1);
  assert.equal(budget.snapshot().attemptsWithoutUsage, 2);
});

test('the execution deadline caps an attempt and is shared by successive calls', async (context) => {
  const seen = [];
  const service = createService(context, (_, { timeoutMs }) => {
    seen.push(timeoutMs);
    return new Promise(() => {});
  }, { LLM_EXECUTION_TIMEOUT_MS: '25' });
  const budget = service.createBudget();
  await assert.rejects(service.generateStructured(request, budget), { code: 'TIMEOUT' });
  await assert.rejects(service.generateStructured(request, budget), { code: 'BUDGET_EXHAUSTED' });
  assert.ok(seen[0] <= 25);
  assert.equal(budget.snapshot().remainingMs, 0);
});

test('four calls and one technical retry are shared by Tutor and Evaluator', async (context) => {
  const observed = [];
  const service = createService(context, ({ agent }, options) => {
    observed.push({ agent, model: options.model, tokens: options.maxOutputTokens, timeout: options.timeoutMs });
    if (observed.length <= 3) throw { status: 429 };
    return response;
  });
  const evaluator = { ...request, agent: 'evaluator' };
  const budget = service.createBudget();
  await assert.rejects(service.generateStructured(request, budget), { code: 'RATE_LIMIT' });
  await assert.rejects(service.generateStructured(evaluator, budget), { code: 'RATE_LIMIT' });
  await service.generateStructured(request, budget);
  await service.generateStructured(evaluator, budget);
  await assert.rejects(service.generateStructured(request, budget), { code: 'BUDGET_EXHAUSTED' });
  assert.equal(observed.length, 5);
  assert.deepEqual(observed[0], { agent: 'tutor', model: environment.LLM_TUTOR_MODEL, tokens: 100, timeout: 500 });
  assert.deepEqual(observed[2], { agent: 'evaluator', model: environment.LLM_EVALUATOR_MODEL, tokens: 50, timeout: 200 });
  assert.equal(budget.snapshot().calls, 4);
  assert.equal(budget.snapshot().retries, 1);
});

test('structural recovery admits a fifth ordinary call while preserving the single retry limit', () => {
  const { LlmBudget } = require('../dist/llm/llm-budget.js');
  const budget = new LlmBudget({ timeoutMs: 60000, maxTokens: 1000 });
  budget.allowStructuralRecovery();
  for (let attempt = 0; attempt < 5; attempt++) budget.take(10, false)();
  assert.throws(() => budget.take(10, false), { code: 'BUDGET_EXHAUSTED' });
  budget.take(10, true)();
  assert.throws(() => budget.take(10, true), { code: 'BUDGET_EXHAUSTED' });
});

test('concurrent requests reserve the budget and provider token overage blocks further calls', async (context) => {
  let finish;
  let invocations = 0;
  const service = createService(context, () => {
    invocations++;
    return new Promise(resolve => { finish = resolve; });
  }, { LLM_EXECUTION_MAX_TOKENS: '100' });
  const budget = service.createBudget();
  const active = service.generateStructured(request, budget);
  await assert.rejects(service.generateStructured(request, budget), { code: 'BUDGET_EXHAUSTED' });
  finish({ ...response, usage: { inputTokens: 95, outputTokens: 12 } });
  await assert.rejects(active, { code: 'BUDGET_EXHAUSTED' });
  await assert.rejects(service.generateStructured(request, budget), { code: 'BUDGET_EXHAUSTED' });
  assert.equal(invocations, 1);
  assert.equal(budget.snapshot().accountedTokens, 107);
});

test('authentication and invalid configuration fail without retries', async (context) => {
  const service = createService(context, () => { throw { status: 401, message: 'sensitive' }; });
  const budget = service.createBudget();
  await assert.rejects(service.generateStructured(request, budget), error =>
    error.code === 'AUTHENTICATION' && !error.message.includes('sensitive'));
  assert.equal(budget.snapshot().retries, 0);
  assert.throws(() => new LlmConfig({}).forAgent('tutor'), { code: 'CONFIGURATION' });
  assert.throws(() => new LlmConfig({ ...environment, LLM_EXECUTION_TIMEOUT_MS: '240001' }).executionLimits(),
    { code: 'CONFIGURATION' });
});

test('the preparation timeout keeps its default and accepts the provisional local maximum', () => {
  assert.equal(new LlmConfig(environment).executionLimits().timeoutMs, 90_000);
  assert.deepEqual(new LlmConfig({
    ...environment, LLM_EXECUTION_TIMEOUT_MS: '240000', LLM_EXECUTION_MAX_TOKENS: '60000',
  }).executionLimits(), { timeoutMs: 240_000, maxTokens: 60_000 });
});

test('normal validation diagnostics mask paths outside the schema and custom error text', async (context) => {
  const entries = [];
  context.mock.method(Logger.prototype, 'log', entry => entries.push(entry));
  const service = new LlmService(new MockLlmProvider(() => response), new LlmConfig(environment));
  const schema = request.schema.superRefine((value, ctx) => {
    ctx.addIssue({ code: 'custom', path: ['answer', 'private-field-name'], message: `secret value ${value.answer}` });
  });
  await assert.rejects(service.generateStructured({ ...request, schema }, service.createBudget()), { code: 'INVALID_OUTPUT' });
  assert.deepEqual(entries[0].failure.issues, [{ path: ['answer', '[redacted]'], code: 'custom' }]);
  assert.doesNotMatch(JSON.stringify(entries), /private-field-name|secret value/);
});

function anthropicToolResponse(output) {
  return Response.json({
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'claude-effective-test',
    content: [{ id: 'toolu_test', type: 'tool_use', name: 'structured_response', input: output }],
    stop_reason: 'tool_use',
    stop_sequence: null,
    usage: { input_tokens: 12, output_tokens: 7 },
  });
}

test('Claude output that fails Zod validation uses one request and no retry', async (context) => {
  const fetch = context.mock.method(globalThis, 'fetch', async () =>
    anthropicToolResponse({ answer: 'invalid' }));
  const config = new LlmConfig({ ...environment, ANTHROPIC_API_KEY: 'test-only' });
  const service = new LlmService(new LangChainAdapter(config), config);
  const budget = service.createBudget();

  await assert.rejects(service.generateStructured(request, budget), { code: 'INVALID_OUTPUT', retryable: false });
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(budget.snapshot().calls, 1);
  assert.equal(budget.snapshot().retries, 0);
});

test('a Claude response whose Zod validation times out uses one request and no retry', async (context) => {
  const fetch = context.mock.method(globalThis, 'fetch', async () => anthropicToolResponse(response.output));
  const config = new LlmConfig({ ...environment, ANTHROPIC_API_KEY: 'test-only' });
  const service = new LlmService(new LangChainAdapter(config), config);
  const budget = service.createBudget();
  let validationStarted = false;
  const schema = request.schema.superRefine(() => {
    validationStarted = true;
    return new Promise(() => {});
  });

  const error = await service.generateStructured({ ...request, schema }, budget).catch(error => error);
  assert.ok(validationStarted);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(budget.snapshot().calls, 1);
  assert.equal(budget.snapshot().retries, 0);
  assert.equal(budget.snapshot().accountedTokens, 19);
  assert.equal(error.code, 'INVALID_OUTPUT');
  assert.equal(error.retryable, false);
});

test('exceptions thrown by Zod cannot be interpreted as provider errors', async (context) => {
  const respond = context.mock.fn(() => response);
  const service = createService(context, respond);
  const budget = service.createBudget();
  const schema = request.schema.superRefine(() => {
    throw Object.assign(new Error('sensitive validation detail'), { name: 'TimeoutError' });
  });

  await assert.rejects(service.generateStructured({ ...request, schema }, budget), error =>
    error.code === 'INVALID_OUTPUT' && !error.retryable && !error.message.includes('sensitive'));
  assert.equal(respond.mock.callCount(), 1);
  assert.equal(budget.snapshot().retries, 0);
});

test('permanent provider errors and missing credentials do not consume a retry', async (context) => {
  context.mock.method(Logger.prototype, 'log', () => {});
  const fetch = context.mock.method(globalThis, 'fetch', async () =>
    Response.json({ type: 'error', error: { type: 'api_error', message: 'not implemented' } }, { status: 501 }));

  const withoutKey = new LlmConfig(environment);
  const unconfigured = new LlmService(new LangChainAdapter(withoutKey), withoutKey);
  const unconfiguredBudget = unconfigured.createBudget();
  await assert.rejects(unconfigured.generateStructured(request, unconfiguredBudget), { code: 'CONFIGURATION' });
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(unconfiguredBudget.snapshot().retries, 0);

  const config = new LlmConfig({ ...environment, ANTHROPIC_API_KEY: 'test-only' });
  const service = new LlmService(new LangChainAdapter(config), config);
  const budget = service.createBudget();
  await assert.rejects(service.generateStructured(request, budget), { code: 'PROVIDER', retryable: false });
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(budget.snapshot().retries, 0);
});

test('Anthropic adapter uses structured tool output and normalizes actual SDK response metadata via fake HTTP', async (context) => {
  const fake = context.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(new URL(url).origin, 'https://api.anthropic.com');
    const payload = JSON.parse(init.body);
    assert.equal(payload.model, environment.LLM_TUTOR_MODEL);
    assert.equal(payload.max_tokens, 100);
    assert.equal(payload.tools[0].name, 'structured_response');
    assert.equal(payload.tools[0].input_schema.properties.answer.type, 'integer');
    return anthropicToolResponse(response.output);
  });
  const config = new LlmConfig({ ...environment, ANTHROPIC_API_KEY: 'test-only' });
  const adapter = new LangChainAdapter(config);
  const result = await adapter.generateStructured(request, {
    ...config.forAgent('tutor'), signal: new AbortController().signal,
  });
  assert.deepEqual(result, response);
  assert.equal(fake.mock.callCount(), 1);
});

test('Anthropic adapter disables SDK retries so the service owns the retry budget', async (context) => {
  const fake = context.mock.method(globalThis, 'fetch', async () => Response.json({
    type: 'error',
    error: { type: 'overloaded_error', message: 'sensitive upstream response' },
  }, { status: 529 }));
  const config = new LlmConfig({ ...environment, ANTHROPIC_API_KEY: 'test-only' });
  const adapter = new LangChainAdapter(config);
  await assert.rejects(adapter.generateStructured(request, {
    ...config.forAgent('tutor'), signal: new AbortController().signal,
  }), error => error.code === 'TRANSIENT' && !error.message.includes('sensitive'));
  assert.equal(fake.mock.callCount(), 1);

  const service = new LlmService(adapter, config);
  const budget = service.createBudget();
  await assert.rejects(service.generateStructured(request, budget), { code: 'TRANSIENT' });
  assert.equal(fake.mock.callCount(), 3);
  assert.equal(budget.snapshot().calls, 1);
  assert.equal(budget.snapshot().retries, 1);
});

test('concurrent responses settle tokens before asynchronous Zod validation', async (context) => {
  let finishValidation;
  let notifyValidation;
  const validationStarted = new Promise(resolve => { notifyValidation = resolve; });
  const pendingValidation = new Promise(resolve => { finishValidation = resolve; });
  const schema = request.schema.superRefine(async () => {
    notifyValidation();
    await pendingValidation;
  });
  const service = createService(context, () => ({ ...response, usage: { inputTokens: 100, outputTokens: 10 } }),
    { LLM_EXECUTION_MAX_TOKENS: '200' });
  const budget = service.createBudget();
  const first = service.generateStructured({ ...request, schema }, budget);
  await validationStarted;
  try {
    await assert.rejects(service.generateStructured(request, budget), { code: 'BUDGET_EXHAUSTED' });
    assert.equal(budget.snapshot().calls, 1);
    assert.equal(budget.snapshot().accountedTokens, 110);
  } finally {
    finishValidation();
  }
  assert.deepEqual(await first, response.output);
});

test('parallel in-flight responses cannot both succeed if combined usage exceeds the cap', async (context) => {
  const pending = [];
  const service = createService(context, () => new Promise(resolve => { pending.push(resolve); }),
    { LLM_EXECUTION_MAX_TOKENS: '200' });
  const budget = service.createBudget();
  const first = service.generateStructured(request, budget);
  const second = service.generateStructured(request, budget);
  const result = { ...response, usage: { inputTokens: 100, outputTokens: 10 } };
  pending[0](result);
  pending[1](result);
  const values = await Promise.allSettled([first, second]);
  assert.equal(values[0].status, 'fulfilled');
  assert.equal(values[1].status, 'rejected');
  assert.equal(values[1].reason.code, 'BUDGET_EXHAUSTED');
  assert.equal(budget.snapshot().accountedTokens, 220);
});

test('OpenRouter sends Sonnet to the cheapest eligible endpoint with bearer auth only', async context => {
  const model = 'anthropic/claude-sonnet-4.6:floor';
  const config = new LlmConfig({ ...environment, ANTHROPIC_API_KEY: 'sk-or-test',
    LLM_TUTOR_MODEL: model, LLM_EVALUATOR_MODEL: model });
  const fake = context.mock.method(globalThis, 'fetch', async () => anthropicToolResponse(response.output));
  const adapter = new LangChainAdapter(config);
  for (const agent of ['tutor', 'evaluator']) {
    const result = await adapter.generateStructured({ ...request, agent }, {
      ...config.forAgent(agent), signal: new AbortController().signal,
    });
    assert.deepEqual(result.output, response.output);
    const [url, init] = fake.mock.calls.at(-1).arguments;
    assert.equal(new URL(url).origin + new URL(url).pathname, 'https://openrouter.ai/api/v1/messages');
    assert.equal(JSON.parse(init.body).model, model);
    assert.equal(init.headers.get('authorization'), 'Bearer sk-or-test');
    assert.equal(init.headers.has('x-api-key'), false);
    assert.equal(init.redirect, 'error');
  }
  await assert.rejects(adapter.generateStructured(request, {
    ...config.forAgent('tutor'), model: 'claude-sonnet-4-6', signal: new AbortController().signal,
  }), { code: 'CONFIGURATION' });
  assert.equal(fake.mock.callCount(), 2);
});
