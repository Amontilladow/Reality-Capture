import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';
import { createRequire } from 'node:module';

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

// OCR for M4OS Scan (src/lib/scanner/ocr.ts): Tesseract's worker, engine and language data, copied from node_modules
// to /ocr/v7/ so the browser never fetches them from a third party. Served the same way in dev.
function scannerAssets(): Plugin {
  const require = createRequire(__filename);
  const pkg = (name: string) => path.dirname(require.resolve(`${name}/package.json`));
  const files = (): Record<string, string> => {
    const core = path.dirname(createRequire(require.resolve('tesseract.js/package.json')).resolve('tesseract.js-core/package.json'));
    const ocr: Record<string, string> = { 'worker.min.js': path.join(pkg('tesseract.js'), 'dist/worker.min.js') };
    // One of these three is downloaded, whichever the device's processor supports.
    for (const name of ['lstm', 'simd-lstm', 'relaxedsimd-lstm']) ocr[`tesseract-core-${name}.wasm.js`] = path.join(core, `tesseract-core-${name}.wasm.js`);
    for (const lang of ['eng', 'ara']) ocr[`${lang}.traineddata.gz`] = path.join(pkg(`@tesseract.js-data/${lang}`), `4.0.0_best_int/${lang}.traineddata.gz`);
    const out: Record<string, string> = {};
    for (const [name, file] of Object.entries(ocr)) out[`ocr/v7/${name}`] = file;
    // The page-finding model (scanic's neural corner detector), so no photo or request leaves M4OS.
    out['scan-model/v1/doccornernet_lean.bin'] = path.join(pkg('scanic-ml'), 'dist/doccornernet_lean.bin');
    return out;
  };
  return {
    name: 'm4os-scanner-assets',
    configureServer(server) {
      const map = files();
      server.middlewares.use((req, res, next) => {
        const name = (req.url ?? '').split('?')[0].slice(1);
        const file = Object.prototype.hasOwnProperty.call(map, name) ? map[name] : undefined;
        if (!file) return next();
        res.setHeader('Content-Type', name.endsWith('.js') ? 'text/javascript' : 'application/octet-stream');
        res.end(readFileSync(file));
      });
    },
    generateBundle() {
      for (const [name, file] of Object.entries(files())) this.emitFile({ type: 'asset', fileName: name, source: readFileSync(file) });
    },
  };
}

// `import code from './x.ts?inline-bundle'` gives x.ts bundled with all its
// dependencies into one classic (IIFE) script, as a string. Used to run code
// inside a sandboxed srcdoc iframe (file-viewer/PptxPreview): an
// opaque-origin frame can't load our scripts by URL in dev (the dev server
// rightly refuses cross-origin module requests), so the code is embedded
// instead. Same output in dev and production. esbuild comes from Vite's own
// dependency rather than a second copy, so only the slice of its API used
// here is typed.
interface EsbuildLike {
  build(options: Record<string, unknown>): Promise<{
    outputFiles: { text: string }[];
    metafile: { inputs: Record<string, unknown> };
  }>;
}

function inlineBundle(): Plugin {
  const SUFFIX = '?inline-bundle';
  return {
    name: 'm4os-inline-bundle',
    async load(id) {
      if (!id.endsWith(SUFFIX)) return null;
      const file = id.slice(0, -SUFFIX.length);
      const esbuild = createRequire(createRequire(__filename).resolve('vite'))('esbuild') as EsbuildLike;
      const result = await esbuild.build({
        entryPoints: [file],
        bundle: true,
        format: 'iife',
        platform: 'browser',
        target: 'es2020',
        minify: true,
        write: false,
        metafile: true,
        logLevel: 'silent',
      });
      Object.keys(result.metafile.inputs).forEach((input) => this.addWatchFile(path.resolve(input)));
      // Safe to drop into an inline <script>: "</script" can't end it early.
      const code = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
      return `export default ${JSON.stringify(code)};`;
    },
  };
}

export default defineConfig({
  plugins: [react(), versionFile(), inlineBundle(), scannerAssets()],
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
