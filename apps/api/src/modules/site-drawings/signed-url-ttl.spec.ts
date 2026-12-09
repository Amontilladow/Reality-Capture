import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import { SIGNED_URL_TTL_SECONDS } from '../storage/signed-url-ttl';

// The approved temporary security change: site-drawing signed URLs live 300 seconds, not 900. A signed URL is
// NOT revocable; this narrows the window only. The per-path TTL behaviour is asserted where each path is
// exercised (site-drawings.service.spec.ts: current view and download, superseded watermarked copy, AI re-extraction;
// extract-drawing-fields.spec.ts: import-time extraction). This spec pins the central values and guards against a
// new issuance path quietly using some other number.
describe('site-drawing signed URL lifetimes', () => {
  it('every site-drawing lifetime is 300 seconds and none is the old 900', () => {
    expect(SIGNED_URL_TTL_SECONDS).toEqual({ siteDrawingCurrentRevision: 300, siteDrawingSupersededCopy: 300, siteDrawingAiExtraction: 300 });
    expect(Object.values(SIGNED_URL_TTL_SECONDS)).not.toContain(900);
  });

  const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
  const sources = walk(__dirname).filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'));

  it('every storage URL issued inside the site-drawings module takes its lifetime from the central constants', () => {
    const offenders: string[] = [];
    let issuers = 0;
    for (const file of sources) {
      readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        if (/\.(getReadUrl|getDownloadUrl|getSignedUrl)\(/.test(line) && !line.trim().startsWith('//')) {
          issuers++;
          if (!line.includes('SIGNED_URL_TTL_SECONDS')) offenders.push(`${file.replace(__dirname, '')}:${i + 1}: ${line.trim()}`);
        }
      });
    }
    expect(issuers).toBeGreaterThanOrEqual(4); // download/view, superseded copy, AI re-extraction, import extraction
    expect(offenders).toEqual([]);
  });

  it('no site-drawings source hard-codes 900 as a URL lifetime', () => {
    const hits = sources.flatMap((file) => readFileSync(file, 'utf8').split('\n')
      .map((line, i) => ({ line, i, file }))
      .filter(({ line }) => /expiresIn(Seconds)?\s*[:=]\s*900|getReadUrl\([^)]*,\s*900/.test(line))
      .map(({ file: f, i }) => `${f.replace(__dirname, '')}:${i + 1}`));
    expect(hits).toEqual([]);
  });
});
