import { appendFileSync, readFileSync } from 'node:fs';

const [current, previous] = readFileSync('historial/history.jsonl', 'utf8').trim()
  .split('\n').map(line => JSON.parse(line)).sort((a, b) => b.timestamp - a.timestamp);
const totals = {};
const changes = [];
for (const [key, test] of Object.entries(current.testResults)) {
  totals[test.status] = (totals[test.status] || 0) + 1;
  const before = previous?.testResults[key];
  if (before && before.status !== test.status) {
    changes.push('- ' + test.name + ' · ' + before.status + ' → ' + test.status + ' (' + test.duration + ' ms)');
  }
}
if (!Object.keys(totals).length || (process.env.GITHUB_SHA && !current.name.includes(process.env.GITHUB_SHA))) {
  throw new Error('Faltan los resultados de la versión actual');
}
const lines = ['### ' + current.name, Object.entries(totals).map(([state, n]) => n + ' ' + state).join(' · ')];
if (previous) lines.push('Comparación con ' + previous.name, ...(changes.length ? changes : ['Sin cambios de estado.']));
const text = lines.join('\n\n') + '\n';
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
else console.log(text);
