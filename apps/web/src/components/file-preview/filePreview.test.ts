import { describe, expect, it } from 'vitest';
import { fileExtension, fileKindOf } from './fileKind';
import { sanitizeHtml } from './sanitize';

describe('fileKindOf', () => {
  it('reads the extension from a storage key', () => {
    expect(fileKindOf('co/documents/proj/0b9e.pdf')).toBe('pdf');
    expect(fileKindOf('co/documents/proj/0b9e.DOCX')).toBe('word');
    expect(fileKindOf('co/documents/proj/0b9e.csv')).toBe('sheet');
    expect(fileKindOf('part.stl')).toBe('model3d');
    expect(fileKindOf('handover.pptx')).toBe('slides');
    expect(fileKindOf('notes.md')).toBe('markdown');
  });

  it('ignores a signed URL query string', () => {
    expect(fileExtension('https://bucket/a/b.xlsx?X-Amz-Signature=abc.def')).toBe('xlsx');
  });

  it('falls back to unsupported', () => {
    expect(fileKindOf('legacy.ppt')).toBe('unsupported');
    expect(fileKindOf('noextension')).toBe('unsupported');
    expect(fileKindOf(undefined)).toBe('unsupported');
  });
});

describe('sanitizeHtml', () => {
  it('strips scripts, handlers and javascript: links', () => {
    const out = sanitizeHtml('<p onclick="x()">hi</p><script>alert(1)</script><a href="javascript:alert(1)">bad</a>');
    expect(out).not.toMatch(/script|onclick|javascript:/i);
    expect(out).toContain('hi');
  });

  it('opens external links in a new tab without opener access', () => {
    const out = sanitizeHtml('<a href="https://example.com">ok</a>');
    expect(out).toContain('target="_blank"');
    expect(out).toContain('rel="noopener noreferrer"');
  });
});
