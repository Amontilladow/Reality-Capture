import { describe, expect, it } from 'vitest';
import { needsDefaultTimeout } from './client';

describe('needsDefaultTimeout', () => {
  it('applies to plain JSON requests', () => {
    expect(needsDefaultTimeout({})).toBe(true);
    expect(needsDefaultTimeout({ data: { a: 1 }, responseType: 'json' })).toBe(true);
  });
  it('leaves uploads, downloads and explicit timeouts alone', () => {
    expect(needsDefaultTimeout({ data: new FormData() })).toBe(false);
    expect(needsDefaultTimeout({ data: new Blob(['x']) })).toBe(false);
    expect(needsDefaultTimeout({ data: new Uint8Array(2) })).toBe(false);
    expect(needsDefaultTimeout({ responseType: 'blob' })).toBe(false);
    expect(needsDefaultTimeout({ responseType: 'arraybuffer' })).toBe(false);
    expect(needsDefaultTimeout({ timeout: 900_000 })).toBe(false);
  });
});
