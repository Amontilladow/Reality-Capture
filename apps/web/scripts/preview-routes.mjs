// PREVIEW ONLY: the preview static site has no rewrite rules, so copy the app
// shell to the app routes that get photographed.
import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
const dist = path.resolve(import.meta.dirname, '../dist');
const routes = ['login', 'signup', 'projects', 'projects/p-saadiyat', 'projects/p-saadiyat/site-drawings', 'projects/p-saadiyat/issues', 'projects/p-saadiyat/rfis/main', 'projects/p-saadiyat/reports', 'projects/p-saadiyat/snagging', 'projects/p-saadiyat/qaqc', 'projects/p-saadiyat/captures', 'projects/p-saadiyat/progress-report'];
for (const r of routes) {
  await mkdir(path.join(dist, r), { recursive: true });
  await copyFile(path.join(dist, 'app-shell.html'), path.join(dist, r, 'index.html'));
}
console.log(`preview routes: ${routes.length}`);
