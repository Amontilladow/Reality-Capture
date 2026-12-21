import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import type { Plugin } from 'vite';

// One id per build. Render sets RENDER_GIT_COMMIT during its build; the time
// keeps two local builds of the same commit apart. The running app compares
// its own id with /version.json (written below) to notice a new release; see
// src/lib/app-update.ts.
const BUILD_ID = `${(process.env.RENDER_GIT_COMMIT || 'local').slice(0, 12)}-${Date.now().toString(36)}`;

// Writes dist/version.json: { build, commit, builtAt }. Served with
// Cache-Control: no-cache (render.yaml), and fetched with cache: 'no-store'.
function versionFile(): Plugin {
  return {
    name: 'm4os-version-file',
    apply: 'build',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: JSON.stringify({
          build: BUILD_ID,
          commit: process.env.RENDER_GIT_COMMIT || null,
          builtAt: new Date().toISOString(),
        }),
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), versionFile()],
  define: {
    __APP_BUILD__: JSON.stringify(BUILD_ID),
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  optimizeDeps: {
    // @engineeringos/types is a CJS-compiled workspace package served
    // directly from disk (via /@fs/) rather than pre-bundled, since Vite
    // treats linked workspace packages as project source, not a
    // dependency, by default. A native `import { X } from '@engineeringos/types'`
    // against that raw CJS file fails at dev-server time with "does not
    // provide an export named X" for any runtime value (not type) import;
    // confirmed by hand: the whole app fails to mount, silently, with
    // no console error, because this happens inside main.tsx's own import
    // chain before React ever renders anything. Forcing it through
    // esbuild's pre-bundler here gives it the same CJS->ESM interop real
    // node_modules dependencies get automatically. (build.commonjsOptions
    // below is the equivalent fix for `vite build`, which uses Rollup
    // instead; the two are separate pipelines and neither covers the
    // other.)
    include: ['@engineeringos/types'],
    // dwg-to-dxf locates its .wasm with new URL(..., import.meta.url); the
    // dev pre-bundler moves the JS and breaks that path, so serve it as-is.
    // (vite build resolves the URL correctly without this.)
    exclude: ['dwg-to-dxf'],
  },
  // The file viewer's DXF worker (components/file-viewer/dxf.worker.ts) is
  // an ES module.
  worker: { format: 'es' },
  build: {
    rollupOptions: {
      // Explicit entry point so dev-only HTML (dev-harness/) can never be
      // picked up by Vite's default multi-page auto-discovery, regardless
      // of where such files live in the project.
      input: path.resolve(__dirname, 'index.html'),
    },
    commonjsOptions: {
      // @engineeringos/types is a CJS-compiled workspace package (pnpm
      // symlink, not a node_modules registry install). Rollup's commonjs
      // plugin only converts node_modules/** by default, so without this,
      // any file importing a runtime VALUE (not just a type) from it;
      // e.g. PROJECT_PHASES; fails at production build time with
      // "is not exported", even though `vite dev` and `tsc` both work
      // fine (type-only imports are erased before this ever matters).
      include: [/node_modules/, /packages\/types/],
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
});
