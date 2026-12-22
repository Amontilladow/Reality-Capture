import { describe, it, expect } from 'vitest';
import {
  RFI_PRIORITY_LABELS,
  RFI_WORKFLOW_STATUSES,
  RFI_TERMINAL_STATUSES,
  RFI_CLARIFICATION_SOURCE_STATUSES,
  RFI_RESPOND_SOURCE_STATUSES,
  RFI_REVIEW_SOURCE_STATUSES,
  RFI_WORKFLOW_STATUS_LABELS,
  RFI_IMPACT_LEVELS,
  RFI_IMPACT_LEVEL_LABELS,
  DRAWING_UPDATE_STATUS_LABELS,
  PROJECT_ORGANIZATION_SLOTS,
  PROJECT_ORGANIZATION_SLOT_LABELS,
  RFI_ORIGINS,
  RFI_ORIGIN_LABELS,
  RFI_ATTACHMENT_KINDS,
  RFI_DOCUMENT_TYPES,
  RFI_DOCUMENT_TYPE_LABELS,
  RFI_DISCIPLINES,
  RFI_DISCIPLINE_LABELS,
  RFI_DISCIPLINE_CODES,
  RFI_EXTERNAL_ACCESS_ACTIONS,
  RFI_EXTERNAL_ACCESS_ACTION_LABELS,
} from '../../../../packages/types/src/rfi.types';

const keysOf = (o: object) => Object.keys(o).sort();

describe('rfi.types label maps cover every member', () => {
  it('priority labels', () => {
    expect(RFI_PRIORITY_LABELS).toEqual({ critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' });
  });

  it('workflow status labels', () => {
    expect(keysOf(RFI_WORKFLOW_STATUS_LABELS)).toEqual([...RFI_WORKFLOW_STATUSES].sort());
    expect(RFI_WORKFLOW_STATUS_LABELS.awaiting_clarification).toBe('Awaiting clarification');
    expect(RFI_WORKFLOW_STATUS_LABELS.under_review).toBe('Under review');
  });

  it('impact and drawing-update labels share the impact levels but differ in wording', () => {
    expect(keysOf(RFI_IMPACT_LEVEL_LABELS)).toEqual([...RFI_IMPACT_LEVELS].sort());
    expect(keysOf(DRAWING_UPDATE_STATUS_LABELS)).toEqual([...RFI_IMPACT_LEVELS].sort());
    expect(RFI_IMPACT_LEVEL_LABELS.tbd).toBe('TBD');
    expect(DRAWING_UPDATE_STATUS_LABELS.potential).toBe('TBC (Awaiting Engineer Decision)');
    expect(DRAWING_UPDATE_STATUS_LABELS.tbd).toBe('TBC (Subject to Time/Cost Approval)');
    expect(DRAWING_UPDATE_STATUS_LABELS.yes).toBe(RFI_IMPACT_LEVEL_LABELS.yes);
  });

  it('organization slot labels', () => {
    expect(keysOf(PROJECT_ORGANIZATION_SLOT_LABELS)).toEqual([...PROJECT_ORGANIZATION_SLOTS].sort());
    expect(PROJECT_ORGANIZATION_SLOT_LABELS.ldc).toBe('Lead Design Consultant');
    expect(PROJECT_ORGANIZATION_SLOT_LABELS.main_contractor).toBe('Main Contractor');
  });

  it('origin labels', () => {
    expect(keysOf(RFI_ORIGIN_LABELS)).toEqual([...RFI_ORIGINS].sort());
    expect(RFI_ORIGIN_LABELS.platform).toBe('Raised on platform');
  });

  it('document type labels', () => {
    expect(keysOf(RFI_DOCUMENT_TYPE_LABELS)).toEqual([...RFI_DOCUMENT_TYPES].sort());
    expect(RFI_DOCUMENT_TYPE_LABELS.method_statement).toBe('Method Statement');
    expect(RFI_DOCUMENT_TYPE_LABELS.bim).toBe('BIM');
  });

  it('discipline labels and unique codes', () => {
    expect(keysOf(RFI_DISCIPLINE_LABELS)).toEqual([...RFI_DISCIPLINES].sort());
    expect(keysOf(RFI_DISCIPLINE_CODES)).toEqual([...RFI_DISCIPLINES].sort());
    const codes = Object.values(RFI_DISCIPLINE_CODES);
    expect(new Set(codes).size).toBe(codes.length);
    expect(RFI_DISCIPLINE_CODES.mep_general).toBe('MEP');
    expect(RFI_DISCIPLINE_LABELS.mep_general).toBe('MEP (General)');
    for (const c of codes) expect(c).toMatch(/^[A-Z]+$/);
  });

  it('external access action labels', () => {
    expect(keysOf(RFI_EXTERNAL_ACCESS_ACTION_LABELS)).toEqual([...RFI_EXTERNAL_ACCESS_ACTIONS].sort());
    expect(RFI_EXTERNAL_ACCESS_ACTION_LABELS.review).toBe('Review (approve/reject)');
  });

  it('attachment kinds', () => {
    expect(RFI_ATTACHMENT_KINDS).toEqual(['query', 'response', 'comment']);
  });
});

describe('rfi.types state-machine sets', () => {
  it('terminal statuses', () => {
    expect([...RFI_TERMINAL_STATUSES].sort()).toEqual(['cancelled', 'closed', 'rejected', 'void']);
    expect(RFI_TERMINAL_STATUSES.has('open')).toBe(false);
  });

  it('clarification may start from submitted/open/under_review only', () => {
    expect(RFI_CLARIFICATION_SOURCE_STATUSES.has('submitted')).toBe(true);
    expect(RFI_CLARIFICATION_SOURCE_STATUSES.has('open')).toBe(true);
    expect(RFI_CLARIFICATION_SOURCE_STATUSES.has('under_review')).toBe(true);
    expect(RFI_CLARIFICATION_SOURCE_STATUSES.has('awaiting_clarification')).toBe(false);
    expect(RFI_CLARIFICATION_SOURCE_STATUSES.size).toBe(3);
  });

  it('respond may also start from awaiting_clarification', () => {
    expect(RFI_RESPOND_SOURCE_STATUSES.has('awaiting_clarification')).toBe(true);
    expect(RFI_RESPOND_SOURCE_STATUSES.has('responded')).toBe(false);
    expect(RFI_RESPOND_SOURCE_STATUSES.size).toBe(4);
  });

  it('review starts only from responded/answered', () => {
    expect([...RFI_REVIEW_SOURCE_STATUSES].sort()).toEqual(['answered', 'responded']);
  });

  it('no source set overlaps the terminal set and every member is a workflow status', () => {
    for (const set of [RFI_CLARIFICATION_SOURCE_STATUSES, RFI_RESPOND_SOURCE_STATUSES, RFI_REVIEW_SOURCE_STATUSES]) {
      for (const s of set) {
        expect(RFI_TERMINAL_STATUSES.has(s)).toBe(false);
        expect(RFI_WORKFLOW_STATUSES as readonly string[]).toContain(s);
      }
    }
  });
});
