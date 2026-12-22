import { describe, it, expect } from 'vitest';
import { PROJECT_PHASES, PROJECT_PHASE_LABELS } from '../../../../packages/types/src/project.types';

describe('project.types phases', () => {
  it('runs from pre-construction to post-occupancy in order', () => {
    expect(PROJECT_PHASES[0]).toBe('pre_construction');
    expect(PROJECT_PHASES[PROJECT_PHASES.length - 1]).toBe('post_occupancy');
    expect(PROJECT_PHASES.indexOf('foundation')).toBeLessThan(PROJECT_PHASES.indexOf('structure'));
    expect(PROJECT_PHASES.indexOf('commissioning')).toBeLessThan(PROJECT_PHASES.indexOf('handover'));
    expect(new Set(PROJECT_PHASES).size).toBe(PROJECT_PHASES.length);
  });

  it('labels every phase', () => {
    expect(Object.keys(PROJECT_PHASE_LABELS)).toEqual([...PROJECT_PHASES]);
    expect(PROJECT_PHASE_LABELS.pre_construction).toBe('Pre-Construction');
    expect(PROJECT_PHASE_LABELS.mep_rough_in).toBe('MEP Rough-In');
    expect(PROJECT_PHASE_LABELS.internal_fit_out).toBe('Internal Fit-Out');
    expect(PROJECT_PHASE_LABELS.post_occupancy).toBe('Post-Occupancy');
  });
});
