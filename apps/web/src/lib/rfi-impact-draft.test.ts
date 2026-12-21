import { describe, expect, it } from 'vitest';
import type { Rfi } from '@engineeringos/types';
import { EMPTY_RFI_IMPACT_DRAFT, rfiImpactDraftFrom, rfiImpactDraftToPayload } from './rfi-impact-draft';

describe('rfi-impact-draft', () => {
  it('round-trips numbers through text fields', () => {
    const draft = rfiImpactDraftFrom({
      question: 'Q', costImpactLevel: 'yes', costImpactAmount: 1200, costImpactCurrency: 'AED',
      timeImpactLevel: 'tbd', timeImpactDays: 0, drawingImpactLevel: 'yes', drawingUpdateOwnerId: 'u1',
    } as unknown as Rfi);
    expect(draft.costImpactAmount).toBe('1200');
    expect(draft.timeImpactDays).toBe('0');
    const payload = rfiImpactDraftToPayload(draft);
    expect(payload).toMatchObject({ question: 'Q', costImpactAmount: 1200, costImpactCurrency: 'AED', timeImpactDays: 0, drawingUpdateOwnerId: 'u1' });
    expect(payload.costImpactDescription).toBeUndefined();
  });

  it('drops the drawing update owner when no drawing update is expected', () => {
    const payload = rfiImpactDraftToPayload({ ...EMPTY_RFI_IMPACT_DRAFT, drawingUpdateOwnerId: 'u1', costImpactAmount: '  ' });
    expect(payload.drawingUpdateOwnerId).toBeUndefined();
    expect(payload.costImpactAmount).toBeUndefined();
  });
});
