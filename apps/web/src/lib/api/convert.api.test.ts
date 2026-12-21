import { describe, expect, it } from 'vitest';
import { convertedName, extensionOf, formatOfFile } from './convert.api';

const formats = [
  { id: 'jpg', name: 'JPG', category: 'image', extensions: ['jpg', 'jpeg'] },
  { id: 'dwg', name: 'DWG', category: 'cad', extensions: ['dwg'] },
];

describe('converter helpers', () => {
  it('finds the format from any of its extensions, in any case', () => {
    expect(formatOfFile(formats, 'Site photo.JPEG')?.id).toBe('jpg');
    expect(formatOfFile(formats, 'مخطط.dwg')?.id).toBe('dwg');
    expect(formatOfFile(formats, 'README')).toBeNull();
    expect(formatOfFile(formats, 'a.xyz')).toBeNull();
  });
  it('names the result after the original', () => {
    expect(convertedName('Ground floor.rev2.dwg', 'pdf')).toBe('Ground floor.rev2.pdf');
    expect(convertedName('noext', 'pdf')).toBe('noext.pdf');
    expect(extensionOf('a.B')).toBe('b');
  });
});
