import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { createHttpServer } from './http/http-server';
import { LlmConfig } from './llm/config/llm.config';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule);
  if (process.env.SMOKE_BUCKET) {
    const config = app.get(LlmConfig);
    config.anthropicKey();
    config.executionLimits();
    config.forAgent('tutor');
    config.forAgent('evaluator');
  }
  const probes = process.env.N8N_WEBHOOK_URL ? await import('../server.mjs') : undefined;
  const server = createHttpServer(app, probes?.serveProbe);
  const port = Number(process.env.PORT || 8080);

  await new Promise<void>((resolve) => {
    server.listen(port, '0.0.0.0', () => resolve());
  });

  const shutdown = async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await app.close();
  };

  process.once('SIGINT', () => { void shutdown(); });
  process.once('SIGTERM', () => { void shutdown(); });
}

void bootstrap();
