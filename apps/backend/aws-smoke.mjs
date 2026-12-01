import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { promisify } from 'node:util';

const run = promisify(execFile);
const cliTimeout = 20000;

export async function runAwsSmoke() {
  const probe = randomUUID();
  const bucket = process.env.SMOKE_BUCKET;
  const key = `smoke/${probe}.txt`;
  const dir = await mkdtemp(join(tmpdir(), 'thinkagora-'));
  const input = join(dir, 'input.txt');
  const output = join(dir, 'output.txt');
  const aws = (operation, args = []) => run('aws', [
    's3api', operation, '--bucket', bucket, '--key', key, ...args,
  ], { timeout: cliTimeout });

  let stage = 's3';
  let uploaded = false;
  try {
    await writeFile(input, probe);
    await aws('put-object', ['--body', input]);
    uploaded = true;
    await aws('get-object', [output]);
    const storedProbe = await readFile(output, 'utf8');
    if (storedProbe !== probe) throw new Error();

    stage = 'n8n';
    const url = new URL(process.env.N8N_WEBHOOK_URL);
    url.searchParams.set('probe', storedProbe);
    const confirmedProbe = await verifyWorkflow(url, probe);

    stage = 'pgvector';
    await verifyVector(confirmedProbe);

    stage = 's3_cleanup';
    await aws('delete-object');
    uploaded = false;
    return { status: 'ok', release: process.env.APP_VERSION, probe, checks: ['s3', 'n8n', 'pgvector'] };
  } catch {
    throw new Error(stage);
  } finally {
    if (uploaded) await aws('delete-object').catch(() => {});
    await rm(dir, { recursive: true, force: true });
  }
}

async function verifyWorkflow(url, probe) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(2500) });
      if (response.ok) {
        const result = await response.json();
        if (result?.service === 'n8n' && result.probe === probe) return result.probe;
        throw new Error('Unexpected probe response');
      }
      await response.body?.cancel();
    } catch (error) {
      if (attempt === 19) throw error;
    }
    await setTimeout(3000);
  }
  throw new Error('Workflow did not respond');
}

async function verifyVector(probe) {
  // El valor se valida antes de usarlo en la consulta de prueba.
  if (!/^[0-9a-f-]{36}$/.test(probe)) throw new Error('Invalid identifier');
  const query = `
    BEGIN;
    SELECT pg_advisory_xact_lock(7210839);
    CREATE EXTENSION IF NOT EXISTS vector;
    CREATE TEMP TABLE smoke_vectors (probe uuid, embedding vector(3)) ON COMMIT DROP;
    INSERT INTO smoke_vectors VALUES ('${probe}', '[1,2,3]'), (gen_random_uuid(), '[8,8,8]');
    SELECT probe FROM smoke_vectors ORDER BY embedding <-> '[1,2,3]' LIMIT 1;
    COMMIT;
  `;
  const { stdout } = await run('psql', ['-XqAt', '-v', 'ON_ERROR_STOP=1', '-c', query], {
    timeout: cliTimeout,
    env: { ...process.env, PGSSLROOTCERT: '/app/rds-ca.pem', PGSSLMODE: 'verify-full' },
  });
  if (!stdout.trim().split(/\r?\n/).includes(probe)) throw new Error('Invalid nearest vector');
}
