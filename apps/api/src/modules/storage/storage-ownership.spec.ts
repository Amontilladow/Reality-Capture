import { ForbiddenException } from '@nestjs/common';
import { assertStorageKeyOwnedBy, isStorageKeyOwnedBy } from './storage-ownership';

// Synthetic ids only.
const C = '11111111-1111-4111-8111-111111111111';
const OTHER_C = '22222222-2222-4222-8222-222222222222';
const P = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_P = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const key = (c = C, t = 'documents', p = P, f = 'f0f0.pdf') => `${c}/${t}/${p}/${f}`;

describe('storage key ownership', () => {
  it('accepts a server-shaped key under the caller company and project', () => {
    expect(isStorageKeyOwnedBy(key(), C, P)).toBe(true);
    expect(isStorageKeyOwnedBy(key(), C, P, ['documents'])).toBe(true);
  });

  it.each([
    ['another company (cross-tenant)', key(OTHER_C)],
    ['another project of the same company', key(C, 'documents', OTHER_P)],
    ['a storage area the endpoint does not own', key(C, 'drawings')],
    ['path traversal in the project segment', `${C}/documents/${P}/../${OTHER_P}/f.pdf`],
    ['path traversal as the file', `${C}/documents/${P}/..`],
    ['a leading slash', `/${key()}`],
    ['backslash separators', `${C}\\documents\\${P}\\f.pdf`],
    ['an extra path segment', `${C}/documents/${P}/sub/f.pdf`],
    ['an empty segment', `${C}/documents//f.pdf`],
    ['a NUL byte', `${key()}\0.png`],
    ['a bare filename', 'f.pdf'],
    ['the empty string', ''],
    ['a very long key', `${C}/documents/${P}/${'a'.repeat(600)}`],
  ])('rejects %s', (_label, k) => {
    expect(isStorageKeyOwnedBy(k, C, P, ['documents'])).toBe(false);
  });

  it.each([[undefined], [null], [42], [{}], [['a/b/c/d']]])('rejects the non-string value %p', (v) => {
    expect(isStorageKeyOwnedBy(v, C, P)).toBe(false);
  });

  it('assert throws a 403 with a stable code and does not reveal the key', () => {
    try {
      assertStorageKeyOwnedBy(key(OTHER_C), C, P);
      fail('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(ForbiddenException);
      const body = (e as ForbiddenException).getResponse() as { code: string; message: string };
      expect(body.code).toBe('STORAGE_KEY_NOT_OWNED');
      expect(body.message).not.toContain(OTHER_C);
    }
  });
});
