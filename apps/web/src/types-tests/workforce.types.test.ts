import { describe, it, expect } from 'vitest';
import {
  DEVICE_PLATFORMS,
  ACTIVITY_SOURCES,
  ACTIVITY_TYPES,
  PRODUCTIVITY_CLASSIFICATIONS,
  ATTRIBUTION_METHODS,
  MONITORING_LEVELS,
  PRODUCTIVITY_MODEL_VERSION,
  ABSENCE_TYPES,
  ABSENCE_STATUSES,
  CALENDAR_PROVIDERS,
} from '../../../../packages/types/src/workforce.types';

describe('workforce.types vocabularies', () => {
  it('device platforms and activity sources', () => {
    expect(DEVICE_PLATFORMS).toEqual(['windows', 'macos', 'linux', 'web']);
    expect(ACTIVITY_SOURCES).toEqual(['agent', 'browser_extension', 'manual', 'seed', 'import']);
  });

  it('activity types are unique, upper case and include PRIVATE and UNKNOWN', () => {
    expect(new Set(ACTIVITY_TYPES).size).toBe(ACTIVITY_TYPES.length);
    for (const t of ACTIVITY_TYPES) expect(t).toMatch(/^[A-Z]+$/);
    expect(ACTIVITY_TYPES).toContain('PRIVATE');
    expect(ACTIVITY_TYPES).toContain('UNKNOWN');
    expect(ACTIVITY_TYPES).toContain('IDLE');
  });

  it('productivity classifications form the closed scoring vocabulary', () => {
    expect(PRODUCTIVITY_CLASSIFICATIONS).toEqual(['productive', 'neutral', 'unproductive', 'unclassified']);
    expect(PRODUCTIVITY_MODEL_VERSION).toBe('v1');
  });

  it('attribution methods include the two MVP mechanisms first', () => {
    expect(ATTRIBUTION_METHODS.slice(0, 2)).toEqual(['manual_selection', 'task_context']);
    expect(ATTRIBUTION_METHODS).toContain('ai_inference');
    expect(new Set(ATTRIBUTION_METHODS).size).toBe(ATTRIBUTION_METHODS.length);
  });

  it('monitoring levels go from least to most detailed', () => {
    expect(MONITORING_LEVELS).toEqual(['minimal', 'standard', 'detailed']);
  });

  it('absence and calendar vocabularies', () => {
    expect(ABSENCE_TYPES).toEqual(['vacation', 'sick', 'personal', 'other']);
    expect(ABSENCE_STATUSES).toEqual(['pending', 'approved', 'denied']);
    expect(CALENDAR_PROVIDERS).toEqual(['google_calendar', 'outlook_calendar', 'caldav']);
  });
});
