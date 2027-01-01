import { StorageService, keyExtensionOf, readContentTypeOf } from './storage.service';

// generateKey() uses no instance state, so it is called without building an S3 client.
const generateKey = (filename: string) => StorageService.prototype.generateKey.call({} as StorageService, 'company-1', 'project-1', 'documents', filename);

describe('StorageService.generateKey', () => {
  it('keeps the lower-cased extension of a normal file name', () => {
    expect(generateKey('Plan.PDF')).toMatch(/^company-1\/documents\/project-1\/[0-9a-f-]{36}\.pdf$/);
    expect(generateKey('site.photo.v2.JPEG')).toMatch(/\.jpeg$/);
  });

  it('gives an extensionless name the "bin" extension, never the name itself', () => {
    expect(generateKey('README')).toMatch(/^company-1\/documents\/project-1\/[0-9a-f-]{36}\.bin$/);
    expect(generateKey('README')).not.toMatch(/\.readme$/);
    expect(generateKey('file.')).toMatch(/[0-9a-f-]{36}\.bin$/);
    expect(generateKey('')).toMatch(/[0-9a-f-]{36}\.bin$/);
  });
});

describe('keyExtensionOf', () => {
  it.each([
    ['README', 'bin'],
    ['.env', 'bin'],
    ['file.', 'bin'],
    ['Drawing #3.pdf', 'pdf'], // '#' is part of a file name, not a URL fragment
    ['what?.docx', 'docx'],
    ['v1.2/README', 'bin'], // only the last path segment counts
    ['C:\\scans\\IMG_0001.JPG', 'jpg'],
    ['archive.tar.gz', 'gz'],
  ])('%s -> %s', (name, ext) => {
    expect(keyExtensionOf(name)).toBe(ext);
  });
});

describe('readContentTypeOf', () => {
  it('serves a read link by the extension of the key, never as active content', () => {
    expect(readContentTypeOf('c/documents/p/a.pdf')).toBe('application/pdf');
    expect(readContentTypeOf('c/captures/p/a.mp4')).toBe('video/mp4');
    for (const name of ['a.html', 'a.svg', 'a.js', 'a.bin']) {
      expect(readContentTypeOf(`c/documents/p/${name}`)).toBe('application/octet-stream');
    }
  });

  it('keeps the stored type only for server-written GIS job outputs', () => {
    expect(readContentTypeOf('c/gis-prep/p/job/report.html')).toBeUndefined();
    expect(readContentTypeOf('c/gis-prep/p/upload.html')).toBe('application/octet-stream');
  });
});
