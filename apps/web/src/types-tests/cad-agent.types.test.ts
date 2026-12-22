import { describe, it, expect } from 'vitest';
import {
  CAD_JOB_ACTIVE_STATUSES,
  CAD_JOB_OPEN_STATUSES,
  CAD_JOB_STATUS_LABEL,
  CAD_AGENT_DEFAULT_POLICY,
} from '../../../../packages/types/src/cad-agent.types';

describe('cad-agent.types', () => {
  it('open statuses are WAITING plus every active status', () => {
    expect(CAD_JOB_OPEN_STATUSES).toEqual(['WAITING', ...CAD_JOB_ACTIVE_STATUSES]);
    expect(CAD_JOB_ACTIVE_STATUSES).not.toContain('WAITING');
    for (const done of ['COMPLETED', 'REVIEW_REQUIRED', 'FAILED', 'CANCELLED'] as const) {
      expect(CAD_JOB_OPEN_STATUSES).not.toContain(done);
    }
  });

  it('labels every status with engineer-facing wording', () => {
    expect(Object.keys(CAD_JOB_STATUS_LABEL).sort()).toEqual(
      ['CANCELLED', 'CLAIMED', 'COMPLETED', 'CONVERTING', 'FAILED', 'REVIEW_REQUIRED', 'RUNNING_QC', 'UPLOADING', 'WAITING'],
    );
    expect(CAD_JOB_STATUS_LABEL.CONVERTING).toBe('Converting to DWG');
    expect(CAD_JOB_STATUS_LABEL.RUNNING_QC).toBe('Running Official ADM QC');
    expect(CAD_JOB_STATUS_LABEL.REVIEW_REQUIRED).toBe('Requires Engineering Review');
  });

  it('hides the claim step: CLAIMED reads the same as WAITING', () => {
    expect(CAD_JOB_STATUS_LABEL.CLAIMED).toBe(CAD_JOB_STATUS_LABEL.WAITING);
    expect(CAD_JOB_STATUS_LABEL.WAITING).toBe('Waiting for CAD Workstation');
  });

  it('default policy allows any day/hour and sets resource limits', () => {
    expect(CAD_AGENT_DEFAULT_POLICY).toEqual({
      workingHoursStart: '',
      workingHoursEnd: '',
      workingDays: [],
      idleMinutes: 5,
      preferIdleGraceSeconds: 120,
      minFreeMemoryMb: 2048,
      maxCpuLoadPct: 85,
    });
    expect(CAD_AGENT_DEFAULT_POLICY.maxCpuLoadPct).toBeLessThanOrEqual(100);
  });
});
