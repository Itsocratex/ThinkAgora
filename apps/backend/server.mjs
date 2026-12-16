import { randomUUID } from 'node:crypto';
import { runAwsSmoke } from './aws-smoke.mjs';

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

export function serveProbe(request, response) {
  if (request.method !== 'GET') return false;
  if (request.url === '/integration' && process.env.SMOKE_BUCKET) {
    json(response, integration.status === 'ok' ? 200 : 503, integration);
    return true;
  }
  if (request.url === '/n8n-ping' && !process.env.SMOKE_BUCKET) {
    void checkN8n(response);
    return true;
  }
  return false;
}
