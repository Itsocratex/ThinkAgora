import { appendFileSync } from 'node:fs';

export default async function* summary(events) {
  for await (const { type, data } of events) {
    let line;
    if (type === 'test:coverage') {
      const t = data.summary.totals;
      line = 'Cobertura del código compilado ejecutado (dist/**/*.js) · ' +
        ['coveredLine', 'coveredBranch', 'coveredFunction'].map((k, i) =>
          ['líneas', 'ramas', 'funciones'][i] + ' ' + t[k + 'Percent'].toFixed(2) + '%').join(' · ');
    } else if (type === 'test:summary' && !data.file) {
      const { passed, failed, skipped, cancelled, todo } = data.counts;
      line = 'Backend · ' + passed + ' aprobadas · ' + failed + ' fallidas · ' +
        skipped + ' omitidas · ' + cancelled + ' canceladas · ' + todo + ' pendientes';
    }
    if (line) {
      if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, line + '\n\n');
      yield line + '\n';
    }
  }
}
