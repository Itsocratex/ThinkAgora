export default {
  name: ['ThinkAgora', process.env.SERIE, process.env.GITHUB_SHA].filter(Boolean).join(' · '),
  historyPath: './historial/history.jsonl',
  historyLimit: 30,
  plugins: { awesome: { options: { singleFile: true } } },
};
