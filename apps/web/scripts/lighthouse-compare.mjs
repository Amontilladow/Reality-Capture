// Prints a before/after table from two lighthouse-run.mjs result files, as Markdown (for the job summary).
//   node scripts/lighthouse-compare.mjs <base.json> <head.json>
import { readFile } from 'node:fs/promises';

const [, , baseFile, headFile] = process.argv;
const base = JSON.parse(await readFile(baseFile, 'utf8'));
const head = JSON.parse(await readFile(headFile, 'utf8'));
const s = (ms) => (ms == null ? '–' : `${(ms / 1000).toFixed(2)} s`);
const ms = (v) => (v == null ? '–' : `${Math.round(v)} ms`);
const kib = (b) => (b == null ? '–' : `${Math.round(b / 1024)} KiB`);
const cls = (v) => (v == null ? '–' : v.toFixed(3));
const lines = [
  `### Lighthouse, ${head.profile}, median of ${Object.values(head.results).find(Boolean)?.runs ?? 3} runs (Lighthouse ${head.lighthouse})`,
  '',
  '| Page | Score | FCP | LCP | TBT | CLS | Speed Index | Page weight |',
  '| --- | --- | --- | --- | --- | --- | --- | --- |',
];
for (const p of Object.keys(head.results)) {
  const b = base.results[p];
  const h = head.results[p];
  const pair = (f, k) => `${b ? f(b[k]) : 'new'} → ${h ? f(h[k]) : '–'}`;
  lines.push(`| \`${p}\` | ${pair((v) => String(v), 'score')} | ${pair(s, 'fcp')} | ${pair(s, 'lcp')} | ${pair(ms, 'tbt')} | ${pair(cls, 'cls')} | ${pair(s, 'si')} | ${pair(kib, 'bytes')} |`);
}
console.log(lines.join('\n'));
