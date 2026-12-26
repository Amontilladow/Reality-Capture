// Writes report.json and report.md from a rehearsal's output folder. Called by rehearse.sh, pass or fail.
const fs = require('fs');
const path = require('path');
const out = process.argv[2];
const read = (f) => { try { return fs.readFileSync(path.join(out, f), 'utf8').trim(); } catch { return ''; } };
const pairs = (f) => Object.fromEntries(read(f).split('\n').filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2)));
const tables = (f) => Object.fromEntries([...read(f).matchAll(/^(\w+) rows=(\d+) checksum=(-?\d+)/gm)]
  .map(([, t, rows, checksum]) => [t, { rows: Number(rows), checksum }]));

const meta = pairs('meta.txt');
const steps = read('steps.txt').split('\n').filter(Boolean).map((l) => { const [result, step] = l.split('\t'); return { step, result }; });
const report = {
  result: meta.exit_code === '0' ? 'PASS' : 'FAIL',
  scope: 'Local rehearsal on a copy of an export. This is not a production verification.',
  ...meta, steps,
  before: tables('before.txt'), after: tables('after.txt'),
  evidence: JSON.parse(read('evidence.json') || 'null'),
};
fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
const counts = Object.entries(report.before)
  .map(([t, b]) => `| ${t} | ${b.rows} | ${report.after[t]?.rows ?? '-'} | ${report.after[t]?.checksum === b.checksum ? 'yes' : 'NO'} |`);
fs.writeFileSync(path.join(out, 'report.md'), [
  `# Migration 138 rehearsal: ${report.result}`, '', report.scope, '',
  ...Object.entries(meta).map(([k, v]) => `- ${k}: ${v}`), '',
  '| Step | Result |', '|---|---|', ...steps.map((s) => `| ${s.step} | ${s.result} |`), '',
  '| Table | Rows before | Rows after | Identical |', '|---|---|---|---|', ...counts, '',
  '```', read('evidence.txt'), '```', '',
].join('\n'));
