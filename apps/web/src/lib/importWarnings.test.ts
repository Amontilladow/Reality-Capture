import { describe, it, expect } from 'vitest';
import { readableWarning } from './importWarnings';

describe('stored import warnings', () => {
  it('drops the technical tail of older warnings and keeps which element is missing', () => {
    const text = readableWarning('Skipped IFCWALL 0abc: v[7]?.map is not a function');
    expect(text).toContain('IFCWALL with GlobalId 0abc');
    expect(text).not.toContain('map');
    expect(readableWarning('Fragments generation/upload failed: wasm missing')).not.toContain('wasm');
  });

  it('leaves current warnings as written', () => {
    expect(readableWarning('Not imported: IFCSLAB with GlobalId x.')).toBe('Not imported: IFCSLAB with GlobalId x.');
  });
});
