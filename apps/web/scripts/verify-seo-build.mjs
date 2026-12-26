// Verifies the built site (dist/) against the SEO requirements and prints a
// report. It EMULATES Render's static-site routing from render.yaml with a
// local server; it does not talk to Render, Cloudflare or any real crawler.
//   node scripts/verify-seo-build.mjs   (run after `pnpm build`)
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const renderYaml = await readFile(path.join(root, '../../render.yaml'), 'utf8');
const blockStart = renderYaml.search(/name: (engineeringos-web|m4os-seo-preview-web)\n/);
const web = renderYaml.slice(blockStart);
const isPreview = web.startsWith('name: m4os-seo-preview-web');

const rules = [...web.matchAll(/- type: rewrite\n\s+source: (\S+)\n\s+destination: (\S+)/g)].map((m) => ({ source: m[1], destination: m[2] }));
// The preview Blueprint adds a global noindex header so the test site stays out of search. It is not
// part of the production config, so the emulation drops it to keep checking production behaviour;
// the live preview is checked separately with curl (see docs/seo/HOSTNAME_TEST_PLAN.md).
const headerRules = [...web.matchAll(/- path: (\S+)\n\s+name: (\S+)\n\s+value: (.+)/g)]
  .map((m) => ({ path: m[1], name: m[2], value: m[3].trim() }))
  .filter((h) => !(isPreview && h.path === '/*' && h.name.toLowerCase() === 'x-robots-tag'));
const matches = (pattern, url) => (pattern.endsWith('/*') ? url.startsWith(pattern.slice(0, -1)) : pattern === url);

const exists = async (p) => { try { return (await stat(p)).isFile(); } catch { return false; } };
const TYPES = { '.html': 'text/html', '.xml': 'application/xml', '.txt': 'text/plain', '.js': 'text/javascript', '.css': 'text/css' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x').pathname;
  let file = path.join(dist, url === '/' ? '/index.html' : url);
  let status = 200;
  if (!(await exists(file))) {
    const rule = rules.find((r) => matches(r.source, url));
    if (rule) file = path.join(dist, rule.destination);
    else { file = path.join(dist, '404.html'); status = 404; }
  }
  const headers = { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' };
  for (const h of headerRules) if (matches(h.path, url)) headers[h.name.toLowerCase()] = h.value;
  res.writeHead(status, headers).end(await readFile(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); };

// ---- robots.txt evaluation (RFC 9309: longest matching rule wins, Allow wins ties, * and $ supported)
const robots = await readFile(path.join(dist, 'robots.txt'), 'utf8');
function parseRobots(txt) {
  const groups = []; let cur = null; let lastWasAgent = false;
  for (const raw of txt.split('\n')) {
    const line = raw.split('#')[0].trim(); if (!line) continue;
    const [k, ...v] = line.split(':'); const key = k.toLowerCase(); const val = v.join(':').trim();
    if (key === 'user-agent') { if (!lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); } cur.agents.push(val.toLowerCase()); lastWasAgent = true; }
    else if (key === 'allow' || key === 'disallow') { cur?.rules.push({ allow: key === 'allow', pattern: val }); lastWasAgent = false; }
    else lastWasAgent = false;
  }
  return groups;
}
const toRe = (p) => new RegExp('^' + p.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\$$/, '$'));
function allowed(groups, agent, url) {
  const g = groups.find((x) => x.agents.includes(agent.toLowerCase())) ?? groups.find((x) => x.agents.includes('*'));
  let best = { len: -1, allow: true };
  for (const r of g.rules) {
    if (!r.pattern) continue;
    if (toRe(r.pattern).test(url)) { const len = r.pattern.length; if (len > best.len || (len === best.len && r.allow)) best = { len, allow: r.allow }; }
  }
  return best.allow;
}
const groups = parseRobots(robots);
const PUBLIC = ['/', '/product', '/product/reality-capture', '/product/drawing-management', '/product/bim-coordination', '/product/construction-project-management', '/resources', '/resources/what-is-an-engineering-operations-platform', '/demo', '/developers', '/status'];
const PUBLIC_HTML = PUBLIC.map((p) => (p === '/' ? 'index.html' : p.slice(1) + '/index.html'));
const PRIVATE = ['/login', '/signup', '/forgot-password', '/reset-password', '/accept-invitation', '/register-company', '/pending-approval', '/notifications', '/projects', '/projects/abc/drawings', '/projects/abc/documents', '/rfi/external/tok', '/progress-report/tok', '/documents/external/tok', '/api/v1/health', '/about', '/app-shell.html', '/404.html', '/workforce', '/projects/abc/assets/'];
for (const bot of ['Googlebot', 'Bingbot', 'OAI-SearchBot', 'Claude-SearchBot', 'ChatGPT-User', 'Claude-User', 'SomeOtherBot']) {
  check(`robots: ${bot} may crawl public pages`, PUBLIC.every((u) => allowed(groups, bot, u)));
  check(`robots: ${bot} blocked from private/draft paths`, PRIVATE.every((u) => !allowed(groups, bot, u)), PRIVATE.filter((u) => allowed(groups, bot, u)).join(' '));
}
for (const bot of ['GPTBot', 'ClaudeBot', 'Google-Extended', 'CCBot', 'Bytespider', 'Meta-ExternalAgent', 'Applebot-Extended', 'AI2Bot', 'Amazonbot']) {
  check(`robots: training crawler ${bot} blocked everywhere`, [...PUBLIC, ...PRIVATE].every((u) => !allowed(groups, bot, u)));
}
for (const res of ['/assets/index-abc.js', '/assets/x.css', '/favicon.png', '/favicon.ico', '/favicon-48.png', '/favicon-144.png', '/apple-touch-icon.png', '/manifest.webmanifest', '/og-image.png', '/logo-mark.png', '/branding/reality-capture-hero-dark.webp', '/branding/reality-capture-hero-light.webp']) {
  check(`robots: render resource ${res} fetchable by Googlebot and Bingbot`, allowed(groups, 'Googlebot', res) && allowed(groups, 'Bingbot', res));
}
check('robots: training crawlers still blocked from render resources', ['GPTBot', 'ClaudeBot', 'Google-Extended'].every((b) => !allowed(groups, b, '/assets/x.js')));
check('robots: private paths still blocked for Googlebot after resource allows', ['/projects/assets/', '/rfi/external/tok', '/login', '/workforce'].every((u) => !allowed(groups, 'Googlebot', u)));
check('robots: sitemap fetchable by Googlebot', allowed(groups, 'Googlebot', '/sitemap.xml'));
check('robots: Sitemap directive present', /^Sitemap: https:\/\/www\.m4os\.com\/sitemap\.xml$/m.test(robots));

// ---- sitemap
const sitemap = await readFile(path.join(dist, 'sitemap.xml'), 'utf8');
const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
check('sitemap: well-formed urlset', sitemap.startsWith('<?xml') && sitemap.includes('<urlset') && sitemap.trim().endsWith('</urlset>'));
check('sitemap: only canonical https://www.m4os.com URLs, no duplicates', locs.every((l) => l.startsWith('https://www.m4os.com/')) && new Set(locs).size === locs.length, locs.join(' '));
for (const loc of locs) {
  const p = new URL(loc).pathname;
  const r = await fetch(base + p); const html = await r.text();
  const canon = html.match(/rel="canonical" href="([^"]+)"/)?.[1];
  check(`sitemap: ${p} returns 200, is indexable and self-canonical`, r.status === 200 && canon === loc && /name="robots" content="index, follow"/.test(html) && !r.headers.get('x-robots-tag'), `${r.status} ${canon}`);
  check(`sitemap: ${p} robots.txt-allowed`, allowed(groups, 'Googlebot', p));
}

// ---- internal HTML files requested directly: never indexable, never carry data
for (const f of ['/app-shell.html', '/404.html']) {
  const r = await fetch(base + f); const html = await r.text();
  check(`direct ${f}: noindex header and meta, no canonical, no JSON-LD`,
    /noindex/.test(r.headers.get('x-robots-tag') ?? '') && /name="robots" content="noindex/.test(html) && !/rel="canonical"/.test(html) && !/application\/ld\+json/.test(html),
    `${r.status} x-robots-tag=${r.headers.get('x-robots-tag')}`);
}

// ---- status codes (emulated Render routing)
const expect = [
  ['/', 200], ['/product', 200], ['/product/reality-capture', 200], ['/product/drawing-management', 200], ['/product/bim-coordination', 200], ['/product/construction-project-management', 200], ['/resources', 200], ['/resources/what-is-an-engineering-operations-platform', 200], ['/status', 200], ['/demo', 200], ['/developers', 200], ['/about', 404], ['/about/index.html', 404], ['/sitemap.xml', 200], ['/robots.txt', 200],
  ['/login', 200], ['/signup', 200], ['/projects', 200], ['/projects/abc/issues', 200], ['/rfi/external/tok', 200],
  ['/does-not-exist', 404], ['/product/nope', 404], ['/resources/nope', 404], ['/random/deep/path', 404], ['/sitemap2.xml', 404], ['/.env', 404], ['/api', 404],
];
for (const [u, code] of expect) { const r = await fetch(base + u); check(`status: ${u} -> ${code}`, r.status === code, `got ${r.status}`); }

// ---- every application deep link keeps working: all App.tsx routes (params filled in) and every
// link the API emits to the web app (OAuth callbacks, share links, password reset) get the noindex app shell with 200.
{
  const appSrc = await readFile(path.join(root, 'src/App.tsx'), 'utf8');
  const appLinks = [...appSrc.matchAll(/<Route path="(\/[^"*]*)"/g)].map((m) => m[1].replace(/:[A-Za-z]+/g, 'abc')).filter((u) => !PUBLIC.includes(u));
  const apiLinks = [];
  const apiRoot = path.resolve(root, '../api/src');
  if (await exists(path.join(apiRoot, 'app.module.ts'))) {
    for (const f of (await walk(apiRoot)).filter((x) => x.endsWith('.ts') && !x.endsWith('.spec.ts'))) {
      for (const m of (await readFile(f, 'utf8')).matchAll(/\$\{frontendUrl\}(\/[a-z][a-z0-9\-/]*)/g)) apiLinks.push(m[1].replace(/\/$/, '') + (m[1].endsWith('/') ? '/tok' : ''));
    }
  }
  const links = [...new Set([...appLinks, ...apiLinks])].sort();
  check(`deep links: found App.tsx routes (${appLinks.length}) and API-emitted links (${new Set(apiLinks).size})`, appLinks.length > 20 && (apiLinks.length === 0 || new Set(apiLinks).size >= 6), `${appLinks.length} app, ${apiLinks.length} api`);
  const bad = [];
  for (const u of links) {
    const r = await fetch(base + u + (u === '/reset-password' || u === '/accept-invitation' ? '?token=x' : ''));
    const html = await r.text();
    if (!(r.status === 200 && /noindex/.test(r.headers.get('x-robots-tag') ?? '') && /name="robots" content="noindex/.test(html) && html.includes('id="root"'))) bad.push(`${u}:${r.status}`);
  }
  check('deep links: every app route and API-emitted link returns 200 + app shell + noindex (no 404, no soft redirect)', bad.length === 0, bad.join(' '));
}
// ---- genuine 404s for everything else, with the noindex 404 page
for (const u of ['/workforce/x', '/projects-old', '/loginx', '/assets/missing.js', '/branding/missing.png', '/static/app.js', '/index.html.bak', '/wp-login.php', '/product.html', '/product/x/y', '/documents.pdf']) {
  const r = await fetch(base + u); const html = await r.text();
  check(`404: ${u} is a genuine 404 serving the noindex 404 page`, r.status === 404 && /name="robots" content="noindex/.test(html) && !/rel="canonical"/.test(html), `got ${r.status}`);
}

// ---- private routes not indexable
for (const u of ['/login', '/signup', '/projects', '/projects/abc/documents', '/rfi/external/tok', '/progress-report/tok', '/documents/external/tok', '/notifications', '/pending-approval']) {
  const r = await fetch(base + u); const html = await r.text();
  check(`private: ${u} noindex via header and meta, no canonical, no marketing content`, /noindex/.test(r.headers.get('x-robots-tag') ?? '') && /name="robots" content="noindex, nofollow"/.test(html) && !/rel="canonical"/.test(html) && !/<h1/.test(html) && !/ld\+json/.test(html));
}
const r404 = await fetch(base + '/nothing-here'); const h404 = await r404.text();
check('404 page: status 404, noindex, no scripts', r404.status === 404 && /noindex/.test(h404) && !/<script/.test(h404));

// ---- rendered public HTML
const strip = (h) => h.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
for (const p of PUBLIC) {
  const html = await (await fetch(base + p)).text();
  const text = strip(html);
  check(`html ${p}: exactly one <h1> in raw HTML`, (html.match(/<h1/g) ?? []).length === 1);
  check(`html ${p}: >= 150 words of server-rendered text`, text.split(' ').length >= 150, `${text.split(' ').length} words`);
  check(`html ${p}: uses the name "Reality Capture by M4OS" in text`, /Reality Capture by/.test(text) && /M4OS/.test(text));
  check(`html ${p}: no owner-approval placeholders`, !/to be supplied/.test(html));
  check(`html ${p}: no links to private app routes other than login/signup`, ![...html.matchAll(/href="(\/[^"#]*)"/g)].some((m) => /^\/(projects|rfi|progress-report|documents|notifications|pending-approval)/.test(m[1])));
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => { try { return JSON.parse(m[1]); } catch { return null; } });
  check(`jsonld ${p}: every block parses`, blocks.every(Boolean), `${blocks.length} blocks`);
  // Unconditional: the per-block checks below only exist if a block is found, so a missing block would
  // silently remove checks instead of failing. Assert the expected blocks explicitly.
  const types = blocks.filter(Boolean).map((b) => b['@type']);
  const required = p === '/' ? ['Organization', 'WebSite'] : ['BreadcrumbList'];
  check(`jsonld ${p}: required blocks present (${required.join(', ')})`, required.every((t) => types.includes(t)), `found: ${types.join(', ') || 'none'}`);
  for (const b of blocks.filter(Boolean)) {
    check(`jsonld ${p}: ${b['@type']} has @context and values that appear in visible text`, b['@context'] === 'https://schema.org' && (b.name ? text.includes(b.name) || b['@type'] === 'BreadcrumbList' : true) && !('aggregateRating' in b) && !('review' in b) && !('offers' in b));
    if (b['@type'] === 'BreadcrumbList') check(`jsonld ${p}: breadcrumb items are absolute URLs`, b.itemListElement.every((i) => i.item.startsWith('https://www.m4os.com/')));
  }
}
check('draft /about is unpublished: not built, not in sitemap, not in robots', !(await exists(path.join(dist, 'about', 'index.html'))) && !locs.some((l) => l.endsWith('/about')) && !/^\s*(Allow|Disallow):\s*\/about/im.test(robots));
// ---- build hygiene: nothing unintended is published
import { readdir } from 'node:fs/promises';
async function walk(d) { const out = []; for (const e of await readdir(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) out.push(...(await walk(p))); else out.push(p); } return out; }
const files = (await walk(dist)).map((f) => path.relative(dist, f));
check('dist: no source maps', !files.some((f) => f.endsWith('.map')));
check('dist: no env, key, pem or backup files', !files.some((f) => /(^|\/)\.env|\.pem$|\.key$|\.bak$|\.sql$|\.log$/i.test(f)));
const htmlFiles = files.filter((f) => f.endsWith('.html')).sort();
check('dist: only the expected HTML files exist', JSON.stringify(htmlFiles) === JSON.stringify(['404.html', 'app-shell.html', ...PUBLIC_HTML].sort()), htmlFiles.join(' '));
const sitemapPaths = locs.map((l) => new URL(l).pathname).sort();
check('sitemap: exactly the published indexable pages', JSON.stringify(sitemapPaths) === JSON.stringify([...PUBLIC].sort()), sitemapPaths.join(' '));

// ---- fonts: self-hosted, no third-party font host, Inter only inside the app
{
  const assets = await readdir(path.join(dist, 'assets'));
  const textFiles = [...htmlFiles.map((f) => path.join(dist, f)), ...assets.filter((f) => /\.(css|js)$/.test(f)).map((f) => path.join(dist, 'assets', f))];
  const bodies = await Promise.all(textFiles.map(async (f) => [f, await readFile(f, 'utf8')]));
  const hits = bodies.filter(([, b]) => /fonts\.googleapis\.com|fonts\.gstatic\.com/.test(b)).map(([f]) => path.relative(dist, f));
  check('fonts: no reference to fonts.googleapis.com or fonts.gstatic.com anywhere in dist', hits.length === 0, hits.join(' '));
  check('fonts: Manrope woff2 emitted and preloaded in public pages', assets.some((f) => /^manrope-latin-wght-normal-.+\.woff2$/.test(f)) && PUBLIC_HTML.every((f) => /<link rel="preload" as="font" type="font\/woff2" crossorigin href="\/assets\/manrope-latin-wght-normal-[^"]+\.woff2"/.test(bodies.find(([n]) => n === path.join(dist, f))?.[1] ?? '')));
  const mainCss = bodies.find(([f]) => /assets\/index-.+\.css$/.test(f))?.[1] ?? '';
  const appCss = assets.filter((f) => /^fonts-app-.+\.css$/.test(f));
  check('fonts: Inter @font-face is a separate on-demand chunk, not in the main stylesheet', appCss.length === 1 && !/@font-face\{[^}]*font-family:\s*"?Inter/.test(mainCss), appCss.join(' '));
  const publicHtml = PUBLIC_HTML.map((f) => bodies.find(([n]) => n === path.join(dist, f))?.[1] ?? '');
  check('fonts: public pages do not preload or link Inter', publicHtml.every((h) => !/inter-latin|fonts-app/.test(h)));
}

server.close();
const pad = (s, n) => s + ' '.repeat(Math.max(0, n - s.length));
console.log('# SEO build verification (emulated routing, not production)\n');
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok || !r.detail ? '' : '  [' + r.detail + ']'}`);
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
