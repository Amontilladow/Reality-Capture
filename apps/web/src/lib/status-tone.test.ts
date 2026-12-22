import { describe, expect, it } from 'vitest';
import { ISSUE_STATUSES, RFI_WORKFLOW_STATUSES } from '@engineeringos/types';
import {
  TONE_CLASS, TONE_DOT_CLASS, ISSUE_STATUS_TONE, PRIORITY_TONE, ISSUE_PRIORITY_TONE, RFI_LEGACY_STATUS_TONE,
  RFI_WORKFLOW_STATUS_TONE, RFI_PRIORITY_TONE, SNAG_STATUS_TONE, SNAG_PRIORITY_TONE, SUBMITTAL_STATUS_TONE,
  SUBMITTAL_PRIORITY_TONE, TRANSMITTAL_STATUS_TONE, QA_INSPECTION_STATUS_TONE, PROJECT_STATUS_TONE,
  BIM_MODEL_STATUS_TONE, CAPTURE_STATUS_TONE, type StatusTone,
} from './status-tone';

const TONES: StatusTone[] = ['neutral', 'info', 'progress', 'success', 'warning', 'danger', 'critical'];

describe('status tones', () => {
  it('defines a badge class and a dot class for every tone', () => {
    expect(Object.keys(TONE_CLASS).sort()).toEqual([...TONES].sort());
    expect(Object.keys(TONE_DOT_CLASS).sort()).toEqual([...TONES].sort());
    for (const t of TONES) {
      expect(TONE_CLASS[t]).toMatch(/\S/);
      expect(TONE_DOT_CLASS[t]).toMatch(/^bg-/);
    }
  });

  it('makes critical out-rank danger with a ring, and keeps info off the amber accent', () => {
    expect(TONE_CLASS.critical).toContain(TONE_CLASS.danger);
    expect(TONE_CLASS.critical).toContain('ring-1');
    expect(TONE_CLASS.info).not.toContain('warn');
    expect(TONE_CLASS.success).toBe('bg-ok/15 text-ok');
  });

  it('covers every issue and RFI workflow status with a known tone', () => {
    expect(Object.keys(ISSUE_STATUS_TONE).sort()).toEqual([...ISSUE_STATUSES].sort());
    expect(Object.keys(RFI_WORKFLOW_STATUS_TONE).sort()).toEqual([...RFI_WORKFLOW_STATUSES].sort());
    const maps = [ISSUE_STATUS_TONE, RFI_WORKFLOW_STATUS_TONE, RFI_LEGACY_STATUS_TONE, SNAG_STATUS_TONE, SUBMITTAL_STATUS_TONE,
      TRANSMITTAL_STATUS_TONE, QA_INSPECTION_STATUS_TONE, PROJECT_STATUS_TONE, BIM_MODEL_STATUS_TONE, CAPTURE_STATUS_TONE];
    for (const m of maps) for (const tone of Object.values(m)) expect(TONES).toContain(tone);
  });

  it('uses one shared priority scale across modules', () => {
    expect(PRIORITY_TONE).toEqual({ critical: 'critical', high: 'danger', medium: 'progress', low: 'neutral' });
    for (const m of [ISSUE_PRIORITY_TONE, RFI_PRIORITY_TONE, SNAG_PRIORITY_TONE, SUBMITTAL_PRIORITY_TONE]) expect(m).toBe(PRIORITY_TONE);
  });

  it('reads finished states the same way across modules', () => {
    expect(ISSUE_STATUS_TONE.resolved).toBe('success');
    expect(RFI_WORKFLOW_STATUS_TONE.answered).toBe('success');
    expect(SNAG_STATUS_TONE.verified).toBe('success');
    expect(SUBMITTAL_STATUS_TONE.approved).toBe('success');
    expect(SUBMITTAL_STATUS_TONE.approved_as_noted).toBe('success');
    expect(TRANSMITTAL_STATUS_TONE.acknowledged).toBe('success');
    expect(QA_INSPECTION_STATUS_TONE.passed).toBe('success');
    expect(BIM_MODEL_STATUS_TONE.ready).toBe('success');
    expect(CAPTURE_STATUS_TONE.ready).toBe('success');
  });

  it('treats an open snag as a problem, unlike an open issue or RFI', () => {
    expect(SNAG_STATUS_TONE.open).toBe('danger');
    expect(ISSUE_STATUS_TONE.open).toBe('info');
    expect(RFI_LEGACY_STATUS_TONE.open).toBe('info');
    expect(ISSUE_STATUS_TONE.reopened).toBe('danger');
  });

  it('flags warnings and failures', () => {
    expect(SUBMITTAL_STATUS_TONE.revise_and_resubmit).toBe('warning');
    expect(QA_INSPECTION_STATUS_TONE.passed_with_exceptions).toBe('warning');
    expect(PROJECT_STATUS_TONE.on_hold).toBe('warning');
    expect(QA_INSPECTION_STATUS_TONE.failed).toBe('danger');
    expect(BIM_MODEL_STATUS_TONE.failed).toBe('danger');
    expect(RFI_WORKFLOW_STATUS_TONE.rejected).toBe('danger');
    expect(CAPTURE_STATUS_TONE.uploading).toBe('progress');
  });
});
