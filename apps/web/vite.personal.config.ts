import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { copyFileSync, mkdirSync } from 'node:fs';

// Standalone build of the personal website for moe.m4os.com (owner's spec, 27 Dec 2026):
//   pnpm --filter web build:personal   ->   apps/web/dist-personal/
//
// Separate from the M4OS web build on purpose: its own index.html with the profile's SEO and social-sharing tags
// (link previews do not run JavaScript, and a host-based switch inside the M4OS build would serve the M4OS homepage
// tags at moe.m4os.com), its own small bundle, no service worker, no sign-in code. It reuses the M4OS design system
// (index.css tokens, fonts, Tailwind) and the shared @engineeringos/types package.
// The static title, description and site name. Link previews (LinkedIn, WhatsApp, X, email) and crawlers do not run
// JavaScript, so these must be in the HTML itself (audit, 31 Dec 2026: previews showed "Professional profile").
// At build time the published profile is read from the M4OS API (VITE_API_BASE): its SEO title and description fill
// the tags, its name and headline fill a plain-text summary for readers without JavaScript, and the whole public
// snapshot is written into the page so the site shows at once and survives an API outage (the app refreshes it from
// the API on every visit). Nothing personal sits in this public repository: it all comes from what the owner
// published. PERSONAL_SITE_* build settings still win when set; neutral defaults keep a build without either valid.
const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// JSON inside a <script> element: nothing in it can close the element or start a comment.
const jsonForScript = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

interface PublishedSnapshot {
  displayName?: string; headline?: string; introduction?: string; position?: string;
  personalSite?: { seoTitle?: string; seoDescription?: string; executiveSummary?: string };
}

async function fetchPublished(): Promise<PublishedSnapshot | null> {
  const base = process.env.VITE_API_BASE ?? '';
  if (!/^(https:\/\/|http:\/\/127\.0\.0\.1[:/])/.test(base) || process.env.PERSONAL_SITE_SNAPSHOT === 'off') return null;
  try {
    const res = await fetch(`${base}/public/owner-profile`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: PublishedSnapshot };
    return body?.data?.personalSite && typeof body.data.displayName === 'string' ? body.data : null;
  } catch {
    return null;
  }
}

function siteMeta(): Plugin {
  let snap: PublishedSnapshot | null = null;
  return {
    name: 'personal-site-meta',
    async buildStart() {
      snap = await fetchPublished();
      this.info(snap ? 'personal site: published profile built into the page' : 'personal site: no published profile at build time');
    },
    transformIndexHtml: (html) => {
      const ps = snap?.personalSite ?? {};
      const name = snap?.displayName?.trim() || '';
      const meta: Record<string, string> = {
        PERSONAL_SITE_TITLE: process.env.PERSONAL_SITE_TITLE || ps.seoTitle || name || 'Professional profile',
        PERSONAL_SITE_DESCRIPTION: process.env.PERSONAL_SITE_DESCRIPTION || ps.seoDescription || snap?.headline || 'Engineering leadership and construction technology.',
        PERSONAL_SITE_NAME: process.env.PERSONAL_SITE_NAME || name || 'moe.m4os.com',
        PERSONAL_SITE_PERSON: name || 'Profile',
      };
      let out = html.replace(/%(PERSONAL_SITE_[A-Z_]+)%/g, (m, k: string) => (k in meta ? esc(meta[k]) : m));
      if (snap) {
        out = out.replace('<!--ps-snapshot-->', `<script type="application/json" id="ps-snapshot">${jsonForScript(snap)}</script>`);
        const summary = [ps.executiveSummary || snap.introduction || ''].filter(Boolean).map((t) => `<p>${esc(t)}</p>`).join('');
        out = out.replace('<!--ps-noscript-->', `<h1>${esc(name)}</h1>${snap.headline ? `<p>${esc(snap.headline)}</p>` : ''}${summary}`);
      } else {
        out = out.replace('<!--ps-snapshot-->', '').replace('<!--ps-noscript-->', 'This profile needs JavaScript to load.');
      }
      return out;
    },
  };
}

// A copy of index.html under each page's folder, so a visitor who opens or refreshes moe.m4os.com/experience (or a
// shared link to it) gets the site instead of the host's Not Found. Keep in step with PERSONAL_SITE_PAGES.
export const PERSONAL_SITE_PAGE_FOLDERS = ['experience', 'expertise', 'm4os', 'portfolio', 'contact'] as const;
function pageFolders(): Plugin {
  return {
    name: 'personal-site-page-folders',
    apply: 'build',
    closeBundle() {
      const out = path.resolve(__dirname, 'dist-personal');
      for (const folder of PERSONAL_SITE_PAGE_FOLDERS) {
        mkdirSync(path.join(out, folder), { recursive: true });
        copyFileSync(path.join(out, 'index.html'), path.join(out, folder, 'index.html'));
      }
      // Any other address: the host serves 404.html with a 404 status, and the site shows its own not-found page.
      copyFileSync(path.join(out, 'index.html'), path.join(out, '404.html'));
    },
  };
}

export default defineConfig({
  root: path.resolve(__dirname, 'personal'),
  publicDir: path.resolve(__dirname, 'personal/public'),
  envDir: __dirname,
  plugins: [react(), siteMeta(), pageFolders()],
  resolve: { alias: { '@': path.resolve(__dirname, './src') } },
  optimizeDeps: { include: ['@engineeringos/types'] },
  build: {
    outDir: path.resolve(__dirname, 'dist-personal'),
    emptyOutDir: true,
    commonjsOptions: { include: [/node_modules/, /packages\/types/] },
  },
  server: { port: 5174, fs: { allow: [path.resolve(__dirname, '..', '..')] } },
});
