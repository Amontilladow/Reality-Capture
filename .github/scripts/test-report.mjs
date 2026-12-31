// Writes one package's test counts and line coverage to the job summary, and fails when coverage is below its
// floor in .github/coverage-floors.json. Floors only ever go up; see docs/engineering/QUALITY_GATE.md.
//   node .github/scripts/test-report.mjs <package> <coverage json> [jest/vitest results json]
import { appendFileSync, readFileSync } from 'node:fs';

const [name, coverageFile, resultsFile] = process.argv.slice(2);
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const floor = read(new URL('../coverage-floors.json', import.meta.url))[name];
const coverage = read(coverageFile);
// Istanbul (Jest, Vitest) or coverage.py.
const lines = coverage.total?.lines.pct ?? coverage.totals?.percent_covered;
if (typeof floor !== 'number' || typeof lines !== 'number') {
  console.error(`No coverage floor or no coverage figure for "${name}".`);
  process.exit(1);
}

const r = resultsFile ? read(resultsFile) : null;
const tests = r ? `${r.numPassedTests} passed, ${r.numFailedTests} failed, ${r.numPendingTests} skipped. ` : '';
const summary = `**${name}**: ${tests}Line coverage ${lines.toFixed(1)}% (floor ${floor}%).`;
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n\n`);
if (lines < floor) {
  console.error(`::error::${name} line coverage ${lines.toFixed(1)}% is below its floor of ${floor}%. Add tests for the new code; do not lower the floor.`);
  process.exit(1);
}
