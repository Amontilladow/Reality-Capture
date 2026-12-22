import { describe, it, expect } from 'vitest';
import { GIS_PREP_PROFILES, GIS_PREP_MAX_UPLOAD_MB, GIS_PREP_MAX_UPLOAD_BYTES } from '../../../../packages/types/src/gis-prep.types';

describe('gis-prep.types', () => {
  it('offers the two preparation profiles', () => {
    expect(GIS_PREP_PROFILES).toEqual(['sdd_planning', 'bdms_building']);
  });

  it('limits uploads to 8 binary megabytes', () => {
    expect(GIS_PREP_MAX_UPLOAD_MB).toBe(8);
    expect(GIS_PREP_MAX_UPLOAD_BYTES).toBe(8 * 1024 * 1024);
    expect(GIS_PREP_MAX_UPLOAD_BYTES).toBe(8388608);
    expect(GIS_PREP_MAX_UPLOAD_BYTES).not.toBe(8_000_000);
  });
});
