import { describe, it, expect } from 'vitest';
import { elementStates, simulationRange } from './simulation';

const activity = (code: string, guids: string[], extra = {}) => ({
  code, name: code, plannedStart: '2026-01-05', plannedFinish: '2026-01-10', actualStart: null, actualFinish: null, pct: 0, guids, ...extra,
});

describe('4D element states', () => {
  const list = [
    activity('A', ['g1', 'g2'], { actualStart: '2026-01-05', actualFinish: '2026-01-09', pct: 100 }),
    activity('B', ['g2', 'g3'], { plannedStart: '2026-01-11', plannedFinish: '2026-01-20' }),
  ];
  it('shows the planned sequence on a date', () => {
    expect(Object.fromEntries(elementStates(list, '2026-01-10', 'planned', null))).toEqual({ g1: 'complete', g2: 'in_progress', g3: 'not_started' });
    expect(elementStates(list, '2026-01-04', 'planned', null).get('g1')).toBe('not_started');
  });
  it('compares planned with actual, and claims nothing after the status date', () => {
    expect(Object.fromEntries(elementStates(list, '2026-01-25', 'variance', '2026-01-15'))).toEqual({ g1: 'complete', g2: 'delayed', g3: 'delayed' });
    expect(elementStates(list, '2026-01-25', 'actual', '2026-01-15').get('g3')).toBe('not_started');
  });
  it('spans all linked dates', () => {
    expect(simulationRange(list)).toEqual({ from: '2026-01-05', to: '2026-01-20' });
    expect(simulationRange([])).toBeNull();
  });
});
