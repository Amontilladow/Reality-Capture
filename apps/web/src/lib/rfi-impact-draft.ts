/**
 * The editable pre-response part of an RFI (question plus cost, time and
 * drawing impact) as form state: strings for the free-text and numeric
 * inputs, converted to and from the RFI record in one place.
 */
import { useCallback, useEffect, useState } from 'react';
import type { Rfi, RfiImpactLevel } from '@engineeringos/types';
import type { UpdateRfiPayload } from './api/rfis.api';

export interface RfiImpactDraft {
  question: string;
  costImpactLevel: RfiImpactLevel;
  costImpactAmount: string;
  costImpactCurrency: string;
  costImpactDescription: string;
  timeImpactLevel: RfiImpactLevel;
  timeImpactDays: string;
  timeImpactDescription: string;
  drawingImpactLevel: RfiImpactLevel;
  drawingImpactDescription: string;
  drawingUpdateOwnerId: string;
  timeConsumedHours: string;
  delayDaysToDate: string;
  costIncurred: string;
  costIncurredNote: string;
}

type DraftSource = Pick<Rfi,
  'question' | 'costImpactLevel' | 'costImpactAmount' | 'costImpactCurrency' | 'costImpactDescription'
  | 'timeImpactLevel' | 'timeImpactDays' | 'timeImpactDescription'
  | 'drawingImpactLevel' | 'drawingImpactDescription' | 'drawingUpdateOwnerId' | 'timeConsumedHours' | 'delayDaysToDate' | 'costIncurred' | 'costIncurredNote'>;

export const EMPTY_RFI_IMPACT_DRAFT: RfiImpactDraft = {
  question: '',
  costImpactLevel: 'no', costImpactAmount: '', costImpactCurrency: '', costImpactDescription: '',
  timeImpactLevel: 'no', timeImpactDays: '', timeImpactDescription: '',
  drawingImpactLevel: 'no', drawingImpactDescription: '', drawingUpdateOwnerId: '',
  timeConsumedHours: '', delayDaysToDate: '', costIncurred: '', costIncurredNote: '',
};

export function rfiImpactDraftFrom(rfi: DraftSource): RfiImpactDraft {
  return {
    question: rfi.question ?? '',
    costImpactLevel: rfi.costImpactLevel,
    costImpactAmount: rfi.costImpactAmount != null ? String(rfi.costImpactAmount) : '',
    costImpactCurrency: rfi.costImpactCurrency ?? '',
    costImpactDescription: rfi.costImpactDescription ?? '',
    timeImpactLevel: rfi.timeImpactLevel,
    timeImpactDays: rfi.timeImpactDays != null ? String(rfi.timeImpactDays) : '',
    timeImpactDescription: rfi.timeImpactDescription ?? '',
    drawingImpactLevel: rfi.drawingImpactLevel ?? 'no',
    drawingImpactDescription: rfi.drawingImpactDescription ?? '',
    drawingUpdateOwnerId: rfi.drawingUpdateOwnerId ?? '',
    timeConsumedHours: rfi.timeConsumedHours != null ? String(Number(rfi.timeConsumedHours)) : '',
    delayDaysToDate: rfi.delayDaysToDate != null ? String(rfi.delayDaysToDate) : '',
    costIncurred: rfi.costIncurred != null ? String(Number(rfi.costIncurred)) : '',
    costIncurredNote: rfi.costIncurredNote ?? '',
  };
}

/** Blank text becomes undefined (unchanged); the owner only applies while a drawing update is expected. */
export function rfiImpactDraftToPayload(draft: RfiImpactDraft): UpdateRfiPayload {
  const text = (value: string) => value.trim() || undefined;
  const number = (value: string) => (value.trim() ? Number(value) : undefined);
  return {
    question: draft.question,
    costImpactLevel: draft.costImpactLevel,
    costImpactAmount: number(draft.costImpactAmount),
    costImpactCurrency: text(draft.costImpactCurrency),
    costImpactDescription: text(draft.costImpactDescription),
    timeImpactLevel: draft.timeImpactLevel,
    timeImpactDays: number(draft.timeImpactDays),
    timeImpactDescription: text(draft.timeImpactDescription),
    timeConsumedHours: number(draft.timeConsumedHours),
    delayDaysToDate: number(draft.delayDaysToDate),
    costIncurred: number(draft.costIncurred),
    costIncurredNote: text(draft.costIncurredNote),
    drawingImpactLevel: draft.drawingImpactLevel,
    drawingImpactDescription: text(draft.drawingImpactDescription),
    drawingUpdateOwnerId: draft.drawingImpactLevel !== 'no' ? draft.drawingUpdateOwnerId || undefined : undefined,
  };
}

/** Form state for the draft, reset whenever a fresh RFI record arrives. */
export function useRfiImpactDraft(rfi: DraftSource | undefined) {
  const [draft, setDraft] = useState<RfiImpactDraft>(EMPTY_RFI_IMPACT_DRAFT);
  useEffect(() => {
    if (rfi) setDraft(rfiImpactDraftFrom(rfi));
  }, [rfi]);
  const setField = useCallback(<K extends keyof RfiImpactDraft>(key: K, value: RfiImpactDraft[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  }, []);
  return { draft, setField };
}
