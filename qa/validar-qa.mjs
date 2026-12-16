import assert from 'node:assert/strict';
import { readFileSync, statSync, readdirSync } from 'node:fs';

const json = file => JSON.parse(readFileSync(file, 'utf8'));
const expected = json('criticos.json');
const results = json('resultados/criticos.json');
assert.ok(expected.length && new Set(expected).size === expected.length);
assert.deepEqual(results.map(r => r.titulo).sort(), expected.sort(), 'Faltan casos o hay duplicados');
assert.ok(results.every(r => r.estado === 'passed'), 'Hay casos omitidos o fallidos');
const dir = 'evidencias/' + process.env.CORRIDA + '/';
for (const file of ['sesiones.txt', 'solicitudes.txt']) {
  assert.equal(readFileSync(dir + file, 'utf8').trim().split('\n').length, 6, file);
}
assert.ok(json(dir + 'indice.json').length);
for (const file of [dir + 'indice.csv', 'resultados/junit.xml', 'informe/index.html']) {
  assert.ok(statSync(file).size > 0, file);
}
if (process.env.MODO_CI !== 'ensayo') {
  const delivery = json('entrega.json');
  assert.equal(delivery.owner, process.env.QA_OWNER);
  assert.equal(delivery.sha, process.env.GITHUB_SHA);
  assert.deepEqual(delivery.images, JSON.parse(process.env.RELEASE_IMAGES));
}
const allure = readdirSync('allure-results').filter(name => name.endsWith('-result.json'));
assert.equal(allure.length, expected.length);
assert.ok(allure.every(file => json('allure-results/' + file).status === 'passed'));
