// Post-build step: turns the Vite SPA build into a crawlable static site.
//
//   dist/index.html           prerendered home page (indexable)
//   dist/product/index.html   prerendered public page(s) from src/marketing/page-registry.ts
//   dist/app-shell.html       noindex SPA shell, served for every private route
//   dist/404.html             real 404 page (Render serves it with status 404)
//   dist/robots.txt           generated from the page registry
//   dist/sitemap.xml          canonical, indexable public URLs only
//   dist/.well-known/...      agent discovery: API catalog (RFC 9727), AI
//                             catalog (ARD), agent skills index and skill,
//   dist/openapi/...          and the Public API's OpenAPI description
//                             (src/marketing/agent-discovery.ts)
//
// Uses Vite's SSR loader so the prerendered HTML comes from the very same React
// components users see, not a second hand-written copy of the content.
import { createServer } from 'vite';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, process.argv[2] ?? 'dist');

const server = await createServer({
  root,
  appType: 'custom',
  logLevel: 'error',
  server: { middlewareMode: true },
  // The SSR transform only needs to evaluate the marketing components; keep
  // the heavy BIM/three dependencies out of its way.
  optimizeDeps: { noDiscovery: true, include: [] },
});

try {
  const entry = await server.ssrLoadModule('/src/prerender/entry.tsx');
  const template = await readFile(path.join(dist, 'index.html'), 'utf8');
  if (!template.includes(entry.OUTLET) || !template.includes(entry.HEAD_START)) {
    throw new Error('dist/index.html is missing the SEO template markers');
  }

  // The app shell must be written from the pristine template BEFORE index.html
  // is overwritten with the prerendered home page.
  await writeFile(path.join(dist, 'app-shell.html'), entry.buildAppShellHtml(template));
  await writeFile(path.join(dist, '404.html'), entry.build404Html(template));

  for (const page of entry.publishedPages()) {
    const html = entry.buildPageHtml(template, page, entry.renderMarketingPage(page.path));
    const out = page.path === '/' ? path.join(dist, 'index.html') : path.join(dist, page.path, 'index.html');
    await mkdir(path.dirname(out), { recursive: true });
    await writeFile(out, html);
    console.log(`prerendered ${page.path} -> ${path.relative(root, out)} (${page.indexable ? 'indexable' : 'noindex'})`);
  }

  await writeFile(path.join(dist, 'robots.txt'), entry.buildRobotsTxt(entry.publishedPages()));
  await writeFile(path.join(dist, 'sitemap.xml'), entry.buildSitemapXml(entry.publishedPages()));
  console.log('wrote robots.txt, sitemap.xml, app-shell.html, 404.html');

  // Agent discovery documents. The skills index carries the SHA-256 of the
  // exact SKILL.md bytes written here, so the two can never disagree.
  const put = async (urlPath, body) => {
    const out = path.join(dist, urlPath);
    await mkdir(path.dirname(out), { recursive: true });
    await writeFile(out, body);
  };
  const skill = entry.buildPublicApiSkillMd();
  const skillDigest = createHash('sha256').update(skill, 'utf8').digest('hex');
  await put(entry.PUBLIC_API_SKILL_PATH, skill);
  await put(entry.AGENT_SKILLS_INDEX_PATH, entry.buildAgentSkillsIndex(skillDigest));
  await put(entry.API_CATALOG_PATH, entry.buildApiCatalog());
  await put(entry.AI_CATALOG_PATH, entry.buildAiCatalog());
  await put(entry.OPENAPI_PATH, entry.buildOpenApi());
  console.log('wrote agent discovery documents under .well-known/ and openapi/');
} finally {
  await server.close();
}
