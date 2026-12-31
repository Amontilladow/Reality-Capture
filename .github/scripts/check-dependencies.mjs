// Fails on a known vulnerability in what M4OS runs in production, unless .github/accepted-advisories.json names it.
//   node .github/scripts/check-dependencies.mjs node                 API, IFC worker and web app; high and critical
//   node .github/scripts/check-dependencies.mjs python <audit.json>  a report from pip-audit, which gives no severity
// See "Dependencies" in docs/engineering/QUALITY_GATE.md.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const [kind, file] = process.argv.slice(2);
const accepted = JSON.parse(readFileSync(new URL('../accepted-advisories.json', import.meta.url), 'utf8'))[kind];

function nodeFindings() {
  // pnpm exits 1 when it finds something, so only the report tells a finding from a failed call.
  for (let attempt = 1; attempt <= 3; attempt++) {
    const { stdout } = spawnSync('pnpm', ['audit', '--prod', '--json'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    let report;
    try { report = JSON.parse(stdout); } catch { continue; }
    if (!report.advisories) continue;
    return Object.values(report.advisories)
      .filter((a) => ['high', 'critical'].includes(a.severity))
      // The mobile app is not deployed from here; its findings come from its build tools.
      .filter((a) => a.findings.some((f) => f.paths.some((p) => !p.startsWith('apps__mobile'))))
      .map((a) => ({ key: a.github_advisory_id, text: `${a.severity} in ${a.module_name}, fixed in ${a.patched_versions}: ${a.title}` }));
  }
  throw new Error('No usable answer from pnpm audit after 3 attempts. Nothing was checked.');
}

function pythonFindings() {
  const { dependencies } = JSON.parse(readFileSync(file, 'utf8'));
  if (!dependencies?.length) throw new Error(`${file} lists no packages. Nothing was checked.`);
  const skipped = dependencies.filter((d) => d.skip_reason);
  if (skipped.length) throw new Error(`Not checked: ${skipped.map((d) => `${d.name} (${d.skip_reason})`).join(', ')}`);
  return dependencies.filter((d) => d.vulns?.length)
    .map((d) => ({ key: `${d.name}==${d.version}`, text: `${new Set(d.vulns.map((v) => v.id)).size} known vulnerabilities` }));
}

if (!accepted) throw new Error('Usage: check-dependencies.mjs node | python <audit.json>');
const found = kind === 'node' ? nodeFindings() : pythonFindings();
const fresh = found.filter((f) => !(f.key in accepted));
for (const f of found) if (f.key in accepted) console.log(`accepted  ${f.key}  ${f.text}`);
if (kind === 'node') for (const key of Object.keys(accepted)) if (!found.some((f) => f.key === key)) console.log(`::warning::${key} is gone. Remove it from .github/accepted-advisories.json.`);
for (const f of fresh) console.error(`::error::${f.key}: ${f.text}`);
if (fresh.length) process.exit(1);
console.log('No new finding.');
