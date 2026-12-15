import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { createHttpServer } from './http/http-server';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule);
  const server = createHttpServer(app);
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
