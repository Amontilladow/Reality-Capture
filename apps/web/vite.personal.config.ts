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
// The static title, description and site name come from build settings, so no personal wording sits in this public
// repository before the owner approves it. Values are HTML-escaped. Neutral defaults keep a build without them valid.
const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function siteMeta(): Plugin {
  const meta: Record<string, string> = {
    PERSONAL_SITE_TITLE: process.env.PERSONAL_SITE_TITLE || 'Professional profile',
    PERSONAL_SITE_DESCRIPTION: process.env.PERSONAL_SITE_DESCRIPTION || 'Engineering leadership, construction technology and M4OS.',
    PERSONAL_SITE_NAME: process.env.PERSONAL_SITE_NAME || 'moe.m4os.com',
  };
  return {
    name: 'personal-site-meta',
    transformIndexHtml: (html) => html.replace(/%(PERSONAL_SITE_[A-Z_]+)%/g, (m, k: string) => (k in meta ? esc(meta[k]) : m)),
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
