// Post-build step: turns the Vite SPA build into a crawlable static site.
//
//   dist/index.html           prerendered home page (indexable)
//   dist/product/index.html   prerendered public page(s) from src/marketing/page-registry.ts
//   dist/app-shell.html       noindex SPA shell, served for every private route
//   dist/404.html             real 404 page (Render serves it with status 404)
//   dist/robots.txt           generated from the page registry
//   dist/sitemap.xml          canonical, indexable public URLs only
//
// Uses Vite's SSR loader so the prerendered HTML comes from the very same React
// components users see, not a second hand-written copy of the content.
import { createServer } from 'vite';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');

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
} finally {
  await server.close();
}
