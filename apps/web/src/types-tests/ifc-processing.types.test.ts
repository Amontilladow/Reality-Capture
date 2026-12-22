import { describe, it, expect } from 'vitest';
import { IFC_PROCESSING_QUEUE, IFC_PARSE_JOB_NAME, IFC_PROCESSING_STAGES } from '../../../../packages/types/src/ifc-processing.types';

describe('ifc-processing.types', () => {
  it('names the queue and job', () => {
    expect(IFC_PROCESSING_QUEUE).toBe('ifc-processing');
    expect(IFC_PARSE_JOB_NAME).toBe('parse-ifc');
  });

  it('lists the stages in canonical order', () => {
    expect(IFC_PROCESSING_STAGES).toHaveLength(11);
    expect(IFC_PROCESSING_STAGES[0]).toBe('downloading');
    expect(IFC_PROCESSING_STAGES[1]).toBe('parsing');
    expect(IFC_PROCESSING_STAGES[IFC_PROCESSING_STAGES.length - 1]).toBe('finalizing');
    expect(IFC_PROCESSING_STAGES.indexOf('generating_fragments')).toBeLessThan(IFC_PROCESSING_STAGES.indexOf('uploading_fragments'));
    expect(new Set(IFC_PROCESSING_STAGES).size).toBe(IFC_PROCESSING_STAGES.length);
    expect(IFC_PROCESSING_STAGES.filter((s) => s.startsWith('extracting_'))).toEqual([
      'extracting_hierarchy', 'extracting_properties', 'extracting_quantities',
      'extracting_materials', 'extracting_classifications', 'extracting_relationships',
    ]);
  });
});
