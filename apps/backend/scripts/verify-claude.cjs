require('reflect-metadata');
const assert = require('node:assert/strict');
const { NestFactory } = require('@nestjs/core');
const { z } = require('zod');
const { AppModule } = require('../dist/app.module.js');
const { LlmError } = require('../dist/llm/llm-error.js');
const { LlmService } = require('../dist/llm/llm.service.js');

async function verifyClaude() {
  const app = await NestFactory.createApplicationContext(AppModule);
  try {
    const llm = app.get(LlmService);
    const result = await llm.generateStructured({
      agent: 'tutor',
      promptVersion: 'manual-v1',
      messages: [{ role: 'user', content: '¿Cuánto es 1 + 1? Devuelve el resultado en answer.' }],
      schema: z.object({ answer: z.number().int() }),
    }, llm.createBudget());

    assert.deepEqual(result, { answer: 2 });
    console.log('Prueba real OK:', result);
  } finally {
    await app.close();
  }
}

verifyClaude().catch((error) => {
  if (error instanceof LlmError) {
    console.error(`Prueba de Claude fallida (${error.code}). ${error.message}`);
    if (error.code === 'CONFIGURATION') {
      console.error('Revisa ANTHROPIC_API_KEY, LLM_TUTOR_MODEL, LLM_TUTOR_MAX_OUTPUT_TOKENS y LLM_EXECUTION_MAX_TOKENS.');
    }
  } else {
    console.error('La prueba de Claude falló por un error inesperado.');
  }
  process.exitCode = 1;
});
