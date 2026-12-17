require('reflect-metadata');
const { Test } = require('@nestjs/testing');
const { AppModule } = require('../dist/app.module');
const { createHttpServer } = require('../dist/http/http-server');
const { MockLlmProvider } = require('../dist/llm/adapters/mock-llm.provider');
const { LlmConfig } = require('../dist/llm/config/llm.config');
const { LLM_PROVIDER } = require('../dist/llm/interfaces/llm-provider');
const { mockEnv, makeSixQuestionCandidate, makePassingReport } = require('./session-fixture.cjs');
const { evaluatorWire, requestedScope } = require('../test-support/evaluation-wire.cjs');
const { tutorWire } = require('../test-support/tutor-wire.cjs');

async function start() {
  const candidate = makeSixQuestionCandidate();
  const provider = new MockLlmProvider(async request => {
    // Dejar visible PREPARING durante el ensayo de CP02 con el proveedor local.
    if (process.env.MODO_CI === 'qa' && request.agent === 'tutor') await new Promise(resolve => setTimeout(resolve, 2000));
    return {
      output: request.agent === 'tutor'
        ? tutorWire(candidate, true)
        : evaluatorWire(makePassingReport(candidate), requestedScope(request)),
      usage: { inputTokens: 10, outputTokens: 10 },
    };
  });
  const app = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(LLM_PROVIDER).useValue(provider)
    .overrideProvider(LlmConfig).useValue(new LlmConfig({ ...mockEnv, LLM_TUTOR_TIMEOUT_MS: '5000' }))
    .compile();
  createHttpServer(app).listen(8081, '127.0.0.1');
}

void start();
