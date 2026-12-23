import { describe, it, expect } from 'vitest';
import { CONVERT_MAX_UPLOAD_MB, CONVERT_MAX_UPLOAD_BYTES } from '../../../../packages/types/src/convert.types';

describe('convert.types upload limit', () => {
  it('stays small (the converter shares memory with the AI assistant) and the byte limit is the MB limit in bytes', () => {
    expect(CONVERT_MAX_UPLOAD_MB).toBe(20);
    expect(CONVERT_MAX_UPLOAD_BYTES).toBe(20 * 1024 * 1024);
  });
});
