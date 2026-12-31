import { describe, it, expect } from 'vitest';
import { buildCombinedLetterBody } from './rfi-letters.api';

const rfi = { costImpactLevel: 'yes', costImpactCurrency: 'AED', costImpactDescription: undefined, timeImpactLevel: 'no', timeImpactDays: undefined, timeImpactDescription: undefined } as const;

describe('buildCombinedLetterBody', () => {
  it('lists each RFI, totals estimate and incurred apart, and leaves the time claim to the writer', () => {
    const body = buildCombinedLetterBody({
      recipientTitle: 'QS Engineer', senderName: 'A B',
      rfis: [
        { ...rfi, rfiNumber: 'R-1', subject: 'Slab', costImpactAmount: 1000, costIncurred: 400, createdAt: undefined as never },
        { ...rfi, rfiNumber: 'R-2', subject: 'Wall', costImpactAmount: 250.5, createdAt: undefined as never },
      ],
    });
    expect(body).toContain('1. RFI R-1: Slab');
    expect(body).toContain('2. RFI R-2: Wall');
    expect(body).toContain('Total estimated cost impact: AED 1250.5');
    expect(body).toContain('Total cost incurred to date: AED 400');
    expect(body).toContain('Extension of time claimed: [enter days] calendar days');
  });
});
