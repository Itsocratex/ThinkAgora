import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { runAwsSmoke } from './aws-smoke.mjs';

const page = await readFile(new URL('./public/index.html', import.meta.url));
const version = process.env.APP_VERSION || 'local';
let integration = { status: 'pending' };

if (process.env.SMOKE_BUCKET) {
  void runAwsSmoke().then(
    (result) => { integration = result; },
    (error) => {
      console.error(error.message);
      integration = { status: 'error', stage: error.message };
    },
  );
}

function json(response, status, payload) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(payload));
}

async function checkN8n(response) {
  if (!process.env.N8N_WEBHOOK_URL) {
    return json(response, 503, { status: 'error', error: 'N8N_NOT_CONFIGURED' });
  }

  const probe = randomUUID();
  try {
    const url = new URL(process.env.N8N_WEBHOOK_URL);
    url.searchParams.set('probe', probe);

    const upstream = await fetch(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!upstream.ok) {
      await upstream.body?.cancel();
      return json(response, 502, { status: 'error', error: 'N8N_HTTP_ERROR' });
    }

    const result = await upstream.json();
    if (result?.service === 'n8n' && result.probe === probe) {
      return json(response, 200, { status: 'ok', upstream: 'n8n', probe });
    }
    return json(response, 502, { status: 'error', error: 'N8N_INVALID_RESPONSE' });
  } catch (error) {
    if (error?.name === 'TimeoutError') {
      return json(response, 504, { status: 'error', error: 'N8N_TIMEOUT' });
    }
    return json(response, 502, { status: 'error', error: 'N8N_UNAVAILABLE' });
  }
}

createServer((request, response) => {
  if (request.method !== 'GET') {
    response.setHeader('Allow', 'GET');
    return json(response, 405, { error: 'METHOD_NOT_ALLOWED' });
  }

  switch (request.url?.split('?')[0]) {
    case '/':
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return response.end(page);
    case '/health':
      return json(response, 200, { status: 'ok', component: 'backend', version });
    case '/api/n8n-ping':
      return checkN8n(response);
    case '/api/integration':
      return json(response, integration.status === 'ok' ? 200 : 503, integration);
    default:
      return json(response, 404, { error: 'NOT_FOUND' });
  }
}).listen(Number(process.env.PORT || 8080), '0.0.0.0');
