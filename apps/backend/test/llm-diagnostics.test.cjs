require('reflect-metadata');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Logger } = require('@nestjs/common');
const { z } = require('zod');
const { LlmConfig } = require('../dist/llm/config/llm.config.js');
const { LlmService } = require('../dist/llm/llm.service.js');
const { LangChainAdapter } = require('../dist/llm/adapters/langchain.adapter.js');
const { sanitizeInvalidOutput } = require('../dist/llm/invalid-output-artifact.js');

const apiKey = 'sk-ant-fixture-private';
const model = 'claude-diagnostics-fixture';
const request = {
  agent: 'tutor',
  promptVersion: 'diagnostics-fixture',
  messages: [{ role: 'user', content: 'academic-contents-in-request' }],
  schema: z.strictObject({ answers: z.array(z.strictObject({ value: z.number() })) }),
};

function reply(content, stopReason = 'tool_use') {
  return Response.json({
    id: 'msg_diagnostics',
    type: 'message',
    role: 'assistant',
    model,
    content,
    stop_reason: stopReason,
    stop_sequence: null,
    stop_details: null,
    usage: { input_tokens: 21, output_tokens: 13 },
  }, { headers: { 'request-id': 'req_diagnostics', authorization: 'never-capture-this-header' } });
}

const tool = value => [{ id: 'toolu_diagnostics', name: 'structured_response', type: 'tool_use', input: { answers: [{ value }] } }];

test('experimental invalid capture bounds sanitized text and omits ambiguous fragments', () => {
  const structuredRequest = { ...request, schema: z.strictObject({ reason: z.string() }) };
  const longText = 'Hallazgo disponible. '.repeat(1600) + ' sk-ant-extra-secret-123456';
  const result = sanitizeInvalidOutput(structuredRequest, { reason: longText, thinking: 'untrusted internal block' }, [], false);
  assert.equal(result.format, 'json');
  assert.equal(result.truncated, true);
  assert.equal(result.omittedProperties, 1);
  assert.match(result.content.reason, /^Hallazgo disponible/);
  assert.ok(Buffer.byteLength(JSON.stringify(result.content)) <= 16 * 1024);
  assert.doesNotMatch(JSON.stringify(result), /sk-ant|internal block/);
  for (const value of ['{"headers":{"Authorization":"secret"}', '{"reason":"Hallazgo"} texto posterior']) {
    const record = sanitizeInvalidOutput(structuredRequest, value, [], false);
    assert.equal(record.format, 'omitted');
    assert.equal(record.omissionReason, 'UNRECOGNIZED_TEXT');
    assert.equal(record.content, undefined);
  }
});

function setup(context, respond, timeoutMs = 800) {
  const config = new LlmConfig({
    ANTHROPIC_API_KEY: apiKey,
    LLM_TUTOR_MODEL: model,
    LLM_TUTOR_MAX_OUTPUT_TOKENS: '100',
    LLM_TUTOR_TIMEOUT_MS: String(timeoutMs),
    LLM_EXECUTION_MAX_TOKENS: '1000',
  });
  const fetch = context.mock.method(globalThis, 'fetch', respond);
  const logs = [];
  context.mock.method(Logger.prototype, 'log', entry => logs.push(entry));
  const llm = new LlmService(new LangChainAdapter(config), config);
  return { llm, budget: llm.createBudget(), diagnostics: [], fetch, logs };
}

test('an experimental valid output retains wire metadata, method and measured usage without logging the body', async (context) => {
  const f = setup(context, async () => reply(tool(7)));
  assert.deepEqual(await f.llm.generateStructured(request, f.budget, f.diagnostics), { answers: [{ value: 7 }] });
  assert.equal(f.fetch.mock.callCount(), 1);
  const [attempt] = f.diagnostics;
  assert.equal(attempt.outcome, 'OK');
  assert.equal(attempt.model, model);
  assert.equal(attempt.configuredModel, model);
  assert.equal(attempt.timeoutMs, 800);
  assert.equal(attempt.maxOutputTokens, 100);
  assert.ok(attempt.latencyMs >= 0);
  assert.equal(attempt.retry, false);
  assert.deepEqual(attempt.provider.structuredOutput,
    { method: 'functionCalling', toolName: 'structured_response', includeRaw: true });
  assert.equal(attempt.provider.completion.stopReason, 'tool_use');
  assert.equal(attempt.provider.completion.messageId, 'msg_diagnostics');
  assert.equal(attempt.provider.http.requestId, 'req_diagnostics');
  assert.equal(attempt.provider.http.bodyText, undefined);
  assert.deepEqual(attempt.usage, {
    status: 'MEASURED', measured: { inputTokens: 21, outputTokens: 13 }, reservedOutputTokens: 100, accountedTokens: 34,
  });
  assert.doesNotMatch(JSON.stringify({ logs: f.logs, evidence: f.diagnostics }),
    /academic-contents-in-request|never-capture-this-header/);
  assert.doesNotMatch(JSON.stringify(f.logs), /"answers"|bodyText|req_diagnostics/);
});

test('Zod mismatch records only its path and code and makes no technical retry', async (context) => {
  const f = setup(context, async () => reply(tool(apiKey)));
  await assert.rejects(f.llm.generateStructured(request, f.budget, f.diagnostics), { code: 'INVALID_OUTPUT', retryable: false });
  assert.equal(f.fetch.mock.callCount(), 1);
  assert.equal(f.budget.snapshot().retries, 0);
  const [attempt] = f.diagnostics;
  assert.equal(attempt.failure.stage, 'zod');
  assert.equal(attempt.failure.reason, 'SCHEMA_MISMATCH');
  assert.deepEqual(attempt.failure.issues.map(({ path, code }) => ({ path, code })), [
    { path: ['answers', 0, 'value'], code: 'invalid_type' },
  ]);
  assert.equal(attempt.failure.issues[0].message, undefined);
  assert.equal(attempt.provider.completion.stopReason, 'tool_use');
  assert.equal(attempt.provider.http.bodyText, undefined);
  assert.deepEqual(f.logs[0].failure, attempt.failure);
  assert.equal(f.logs[0].executionId, f.budget.executionId);
  assert.equal(f.logs[0].attempt, 1);
  assert.doesNotMatch(JSON.stringify({ logs: f.logs, diagnostics: f.diagnostics }), /sk-ant-fixture-private|bodyText/);
  assert.equal(attempt.usage.status, 'MEASURED');
});

test('a max_tokens stop is classified before parsing or Zod without retaining the body', async (context) => {
  const f = setup(context, async () => reply([{ type: 'text', text: 'respuesta incompleta' }], 'max_tokens'));
  await assert.rejects(f.llm.generateStructured(request, f.budget, f.diagnostics), { code: 'INVALID_OUTPUT' });
  const [attempt] = f.diagnostics;
  assert.deepEqual(attempt.failure, { stage: 'completion', reason: 'max_tokens' });
  assert.equal(attempt.provider.completion.stopReason, 'max_tokens');
  assert.doesNotMatch(JSON.stringify(attempt), /respuesta incompleta/);
  assert.equal(f.fetch.mock.callCount(), 1);
});

test('a missing tool call is a parsing failure even when includeRaw swallows the parser exception', async (context) => {
  const f = setup(context, async () => reply([{ type: 'text', text: 'sin llamada de herramienta' }], 'end_turn'));
  await assert.rejects(f.llm.generateStructured(request, f.budget), { code: 'INVALID_OUTPUT' });
  assert.deepEqual(f.logs[0].failure, { stage: 'parsing', reason: 'NO_TOOL_CALL' });
  assert.equal(f.logs[0].finishReason, 'end_turn');
  assert.doesNotMatch(JSON.stringify(f.logs), /sin llamada/);
  assert.equal(f.fetch.mock.callCount(), 1);
});

test('malformed successful HTTP JSON is distinguished from a provider rejection', async (context) => {
  const f = setup(context, async () => new Response('{"content":', {
    headers: { 'content-type': 'application/json', 'request-id': 'req_malformed' },
  }));
  await assert.rejects(f.llm.generateStructured(request, f.budget, f.diagnostics), { code: 'PROVIDER' });
  assert.deepEqual(f.diagnostics[0].failure, { stage: 'parsing', reason: 'INVALID_HTTP_JSON' });
  assert.equal(f.diagnostics[0].provider.http.bodyText, undefined);
  assert.equal(f.fetch.mock.callCount(), 1);
});

test('a provider rejection retains HTTP status without being classified as parsing or Zod', async (context) => {
  const f = setup(context, async () => Response.json({
    type: 'error', error: { type: 'authentication_error', message: 'invalid API key' },
  }, { status: 401 }));
  await assert.rejects(f.llm.generateStructured(request, f.budget, f.diagnostics), { code: 'AUTHENTICATION' });
  const [attempt] = f.diagnostics;
  assert.deepEqual(attempt.failure, { stage: 'provider', reason: 'AUTHENTICATION' });
  assert.equal(attempt.provider.http.status, 401);
  assert.equal(attempt.provider.completion, undefined);
  assert.equal(attempt.usage.status, 'UNKNOWN');
  assert.equal(f.fetch.mock.callCount(), 1);
});

test('no response on either timeout leaves usage unknown and records reserves distinctly', async (context) => {
  const f = setup(context, async () => new Promise(() => {}), 25);
  await assert.rejects(f.llm.generateStructured(request, f.budget, f.diagnostics), { code: 'TIMEOUT' });
  assert.equal(f.fetch.mock.callCount(), 2);
  assert.equal(f.budget.snapshot().retries, 1);
  assert.deepEqual(f.diagnostics.map(attempt => attempt.retry), [false, true]);
  assert.deepEqual(f.logs.map(({ executionId, attempt, outcome }) => ({ executionId, attempt, outcome })), [
    { executionId: f.budget.executionId, attempt: 1, outcome: 'TIMEOUT' },
    { executionId: f.budget.executionId, attempt: 2, outcome: 'TIMEOUT' },
  ]);
  for (const attempt of f.diagnostics) {
    assert.deepEqual(attempt.failure, { stage: 'provider', reason: 'TIMEOUT' });
    assert.equal(attempt.provider.http, undefined);
    assert.deepEqual(attempt.usage, {
      status: 'UNKNOWN', measured: null, reservedOutputTokens: 100, accountedTokens: 100,
    });
  }
});

test('without opt-in the SDK response body is never copied for diagnostics', async (context) => {
  const f = setup(context, async () => {
    const response = reply(tool(7));
    context.mock.method(response, 'clone', () => { throw new Error('diagnostic clone'); });
    return response;
  });
  assert.deepEqual(await f.llm.generateStructured(request, f.budget), { answers: [{ value: 7 }] });
  assert.deepEqual(f.diagnostics, []);
});
