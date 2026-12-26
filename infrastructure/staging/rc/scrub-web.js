// STAGING ONLY. Points every production address in the built website at staging, then fails the build if one is left.
const { readdirSync, readFileSync, writeFileSync } = require('fs');
const { join } = require('path');

const { STAGING_API_ORIGIN: api, STAGING_WEB_ORIGIN: web } = process.env;
if (!api || !web) throw new Error('STAGING_API_ORIGIN and STAGING_WEB_ORIGIN are required.');
const dist = process.argv[2] || 'apps/web/dist';
const host = (u) => new URL(u).host;
const swaps = [
  [/https?:\/\/api\.m4os\.com/g, api],
  [/https?:\/\/(www\.)?m4os\.com/g, web],
  [/(?<![\w@.-])api\.m4os\.com/g, host(api)],
  [/(?<![\w@.-])(www\.)?m4os\.com/g, host(web)],
];
const left = /(?<![\w@.-])([\w-]+\.)*(m4os\.com|engineeringos-[\w-]+\.onrender\.com)/;
const bad = [];
for (const f of readdirSync(dist, { recursive: true, withFileTypes: true })) {
  if (!f.isFile() || !/\.(html|js|css|json|txt|xml|md|webmanifest|map)$|^[^.]+$/.test(f.name)) continue;
  const path = join(f.parentPath, f.name);
  const before = readFileSync(path, 'utf8');
  const after = swaps.reduce((s, [re, to]) => s.replace(re, to), before);
  if (after !== before) writeFileSync(path, after);
  if (left.test(after)) bad.push(`${path}: ${after.match(left)[0]}`);
}
if (bad.length) { console.error('Production addresses remain:\n' + bad.join('\n')); process.exit(1); }
console.log('Staging scrub: no production address in the build.');
