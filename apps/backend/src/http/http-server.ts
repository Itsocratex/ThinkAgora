import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { INestApplicationContext } from '@nestjs/common';
import { CatalogController } from '../catalog/catalog.controller';
import { SessionsController } from '../sessions/sessions.controller';
import { HttpApiError } from './http-api-error';

const MAX_BODY_BYTES = 64 * 1024;

function sendJson(
  response: ServerResponse,
  statusCode: number,
  payload: unknown,
  extraHeaders: Record<string, string> = {},
): void {
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    ...extraHeaders,
  });
  response.end(JSON.stringify(payload));
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    throw new HttpApiError(400, 'INVALID_REQUEST', 'La solicitud contiene datos inválidos.');
  }
}

async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buffer.length;
    if (totalBytes > MAX_BODY_BYTES) {
      throw new HttpApiError(400, 'INVALID_REQUEST', 'La solicitud contiene datos inválidos.');
    }
    chunks.push(buffer);
  }

  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (text.length === 0) {
    throw new HttpApiError(400, 'INVALID_REQUEST', 'La solicitud contiene datos inválidos.');
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new HttpApiError(400, 'INVALID_REQUEST', 'La solicitud contiene datos inválidos.');
  }
}

export function createHttpServer(
  appContext: INestApplicationContext,
  serveProbe?: (request: IncomingMessage, response: ServerResponse) => boolean,
): Server {
  const catalogController = appContext.get(CatalogController);
  const sessionsController = appContext.get(SessionsController);

  return createServer((request, response) => {
    if (serveProbe?.(request, response)) return;
    void handleRequest(request, response, catalogController, sessionsController);
  });
}

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  catalogController: CatalogController,
  sessionsController: SessionsController,
): Promise<void> {
  const corsHeaders: Record<string, string> = {
    'Access-Control-Allow-Origin': process.env.CORS_ORIGIN || '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };

  if (request.method === 'OPTIONS') {
    response.writeHead(204, corsHeaders);
    response.end();
    return;
  }

  try {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const pathname = url.pathname;
    const method = request.method ?? 'GET';

    if (pathname === '/health') {
      if (method !== 'GET') {
        sendJson(
          response,
          405,
          { statusCode: 405, code: 'INVALID_REQUEST', message: 'Método HTTP no permitido.' },
          { ...corsHeaders, Allow: 'GET' },
        );
        return;
      }
      sendJson(response, 200, { status: 'ok', component: 'backend' }, corsHeaders);
      return;
    }

    if (pathname === '/subjects') {
      if (method !== 'GET') {
        sendJson(
          response,
          405,
          { statusCode: 405, code: 'INVALID_REQUEST', message: 'Método HTTP no permitido.' },
          { ...corsHeaders, Allow: 'GET' },
        );
        return;
      }
      sendJson(response, 200, catalogController.getSubjects(), corsHeaders);
      return;
    }

    const topicsMatch = /^\/subjects\/([^/]+)\/topics$/.exec(pathname);
    if (topicsMatch) {
      if (method !== 'GET') {
        sendJson(
          response,
          405,
          { statusCode: 405, code: 'INVALID_REQUEST', message: 'Método HTTP no permitido.' },
          { ...corsHeaders, Allow: 'GET' },
        );
        return;
      }
      const subjectId = decodeSegment(topicsMatch[1]);
      sendJson(response, 200, catalogController.getTopics(subjectId), corsHeaders);
      return;
    }

    if (pathname === '/sessions') {
      if (method !== 'POST') {
        sendJson(
          response,
          405,
          { statusCode: 405, code: 'INVALID_REQUEST', message: 'Método HTTP no permitido.' },
          { ...corsHeaders, Allow: 'POST' },
        );
        return;
      }
      const body = await readJsonBody(request);
      const created = sessionsController.createSession(body);
      sendJson(response, 202, created, { ...corsHeaders, 'Cache-Control': 'no-store' });
      return;
    }

    const sessionCommandMatch = /^\/sessions\/([^/]+)\/(answers|advance)$/.exec(pathname);
    if (sessionCommandMatch) {
      if (method !== 'POST') {
        sendJson(
          response,
          405,
          { statusCode: 405, code: 'INVALID_REQUEST', message: 'Método HTTP no permitido.' },
          { ...corsHeaders, Allow: 'POST' },
        );
        return;
      }
      const sessionId = decodeSegment(sessionCommandMatch[1]);
      const body = await readJsonBody(request);
      const session = sessionCommandMatch[2] === 'answers'
        ? sessionsController.submitAnswer(sessionId, body)
        : sessionsController.advance(sessionId, body);
      sendJson(response, 200, session, { ...corsHeaders, 'Cache-Control': 'no-store' });
      return;
    }

    const reviewMatch = /^\/sessions\/([^/]+)\/questions\/([^/]+)$/.exec(pathname);
    if (reviewMatch) {
      if (method !== 'GET') {
        sendJson(
          response,
          405,
          { statusCode: 405, code: 'INVALID_REQUEST', message: 'Método HTTP no permitido.' },
          { ...corsHeaders, Allow: 'GET' },
        );
        return;
      }
      const review = sessionsController.getQuestionReview(decodeSegment(reviewMatch[1]), decodeSegment(reviewMatch[2]));
      sendJson(response, 200, review, { ...corsHeaders, 'Cache-Control': 'no-store' });
      return;
    }

    const sessionMatch = /^\/sessions\/([^/]+)$/.exec(pathname);
    if (sessionMatch) {
      if (method !== 'GET') {
        sendJson(
          response,
          405,
          { statusCode: 405, code: 'INVALID_REQUEST', message: 'Método HTTP no permitido.' },
          { ...corsHeaders, Allow: 'GET' },
        );
        return;
      }
      const sessionId = decodeSegment(sessionMatch[1]);
      const session = sessionsController.getSession(sessionId);
      sendJson(response, 200, session, { ...corsHeaders, 'Cache-Control': 'no-store' });
      return;
    }

    throw new HttpApiError(404, 'RESOURCE_NOT_FOUND', 'El recurso solicitado no está disponible.');
  } catch (error) {
    if (error instanceof HttpApiError) {
      sendJson(response, error.statusCode, error.toBody(), corsHeaders);
      return;
    }
    sendJson(
      response,
      500,
      {
        statusCode: 500,
        code: 'INTERNAL_ERROR',
        message: 'Ocurrió un error interno inesperado.',
      },
      corsHeaders,
    );
  }
}
