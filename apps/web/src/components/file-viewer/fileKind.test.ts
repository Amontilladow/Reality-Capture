import { describe, expect, it } from 'vitest';
import { detectFileKind, extensionOf, nameWithExtension } from './fileKind';

describe('extensionOf', () => {
  it('reads the extension from a plain name, case-insensitively', () => {
    expect(extensionOf('Level 3 GA.DXF')).toBe('dxf');
    expect(extensionOf('archive.tar.gz')).toBe('gz');
    expect(extensionOf('README')).toBe('');
    expect(extensionOf('.env')).toBe('');
  });

  it('ignores the signature query of a presigned URL', () => {
    expect(extensionOf('https://r2.example.com/co/proj/documents/abc-plan.pdf?X-Amz-Signature=x.y&X-Amz-Expires=120')).toBe('pdf');
  });

  it('decodes encoded names', () => {
    expect(extensionOf('https://r2.example.com/k/Site%20Plan.dxf')).toBe('dxf');
  });
});

describe('detectFileKind', () => {
  it.each([
    ['drawing.pdf', 'pdf'], ['photo.JPG', 'image'], ['walk.mov', 'video'], ['memo.docx', 'docx'],
    ['boq.xlsx', 'sheet'], ['export.csv', 'csv'], ['plan.dxf', 'dxf'], ['notes.txt', 'text'],
  ])('%s opens as %s', (filename, kind) => {
    expect(detectFileKind({ filename })).toBe(kind);
  });

  it('prefers the extension over a generic stored MIME type', () => {
    expect(detectFileKind({ filename: 'plan.dxf', mimeType: 'application/octet-stream' })).toBe('dxf');
  });

  it('falls back to the MIME type when the name has no extension', () => {
    expect(detectFileKind({ filename: 'Method statement', mimeType: 'application/pdf' })).toBe('pdf');
  });

  it('uses the URL path when the name has no extension', () => {
    expect(detectFileKind({ filename: 'Method statement', url: 'https://x/y/ms.docx?sig=1' })).toBe('docx');
  });

  it('never previews SVG, HTML or executables (they could carry script)', () => {
    expect(detectFileKind({ filename: 'logo.svg', mimeType: 'image/svg+xml' })).toBe('unsupported');
    expect(detectFileKind({ filename: 'page.html', mimeType: 'text/html' })).toBe('unsupported');
    expect(detectFileKind({ filename: 'setup.exe' })).toBe('unsupported');
  });

  it('does not preview DWG (download only; no GPL converter shipped)', () => {
    expect(detectFileKind({ filename: 'plan.dwg' })).toBe('unsupported');
    expect(detectFileKind({ filename: 'plan', mimeType: 'image/vnd.dwg' })).toBe('unsupported');
  });

  it('leaves legacy Office formats for a later phase', () => {
    expect(detectFileKind({ filename: 'old.doc' })).toBe('unsupported');
    expect(detectFileKind({ filename: 'old.xls' })).toBe('unsupported');
    expect(detectFileKind({ filename: 'deck.pptx' })).toBe('unsupported');
  });
});

describe('nameWithExtension', () => {
  it('appends the stored extension when the title lacks it', () => {
    expect(nameWithExtension('Structural GA', 'co/p/documents/uuid-structural-ga.dxf')).toBe('Structural GA.dxf');
  });
  it('leaves a title that already has it', () => {
    expect(nameWithExtension('ga.dxf', 'k/uuid-ga.dxf')).toBe('ga.dxf');
  });
  it('leaves the title alone when nothing is stored', () => {
    expect(nameWithExtension('Link to Aconex', undefined)).toBe('Link to Aconex');
  });
});
