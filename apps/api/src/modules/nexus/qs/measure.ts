// QS measurement: what a BOQ item measures from its mapped IFC elements. Raw IFC quantities are never changed
// and are never treated as payable; executed quantities are a separate, verified record.

export interface MeasurementRule { quantityName: string; factor: number; deduction: number; addition: number }

export interface MappedElement {
  seriesId: string;
  ifcGuid: string;
  quantityName: string;
  /** Raw value in the current model revision; null when the element is gone or has no such quantity. */
  value: number | null;
  present: boolean;
  unit: string | null;
}

export interface Adjustment {
  seriesId: string;
  ifcGuid: string;
  quantityName: string;
  originalQty: number;
  adjustedQty: number;
  status: 'pending' | 'approved' | 'rejected';
}

export type ElementState = 'mapped' | 'under_review' | 'adjusted' | 'superseded' | 'removed' | 'no_quantity';

export interface MeasuredElement extends MappedElement { state: ElementState; measured: number }

export const elementKey = (e: { seriesId: string; ifcGuid: string; quantityName: string }) => `${e.seriesId}|${e.ifcGuid}|${e.quantityName}`;

export const roundQty = (n: number) => Math.round(n * 1000) / 1000;
export const roundMoney = (n: number) => Math.round(n * 100) / 100;

const sameQty = (a: number, b: number) => Math.abs(a - b) <= Math.max(1e-6, Math.abs(a) * 1e-6);

/** `adjustments` newest first: the latest decision on an element wins. */
export function measureElements(elements: MappedElement[], adjustments: Adjustment[]): MeasuredElement[] {
  const latest = new Map<string, Adjustment>();
  for (const a of adjustments) if (a.status !== 'rejected' && !latest.has(elementKey(a))) latest.set(elementKey(a), a);
  return elements.map((e) => {
    if (!e.present) return { ...e, state: 'removed', measured: 0 };
    if (e.value === null) return { ...e, state: 'no_quantity', measured: 0 };
    const adj = latest.get(elementKey(e));
    if (!adj) return { ...e, state: 'mapped', measured: e.value };
    // An adjustment made against a different model quantity is not carried over; it must be reassessed.
    if (!sameQty(adj.originalQty, e.value)) return { ...e, state: 'superseded', measured: e.value };
    if (adj.status === 'pending') return { ...e, state: 'under_review', measured: e.value };
    return { ...e, state: 'adjusted', measured: adj.adjustedQty };
  });
}

/** Item quantity = (sum of element quantities) x factor - deduction + addition. Null when nothing is mapped. */
export function itemQuantity(elements: MeasuredElement[], rule: Pick<MeasurementRule, 'factor' | 'deduction' | 'addition'>): number | null {
  if (!elements.length) return null;
  const gross = elements.reduce((n, e) => n + e.measured, 0);
  return roundQty(gross * rule.factor - rule.deduction + rule.addition);
}

export interface CostLine {
  contractQty: number; rate: number; contractValue: number;
  modelQty: number | null; modelValue: number | null;
  executedQty: number; executedValue: number;
  /** Model minus contract. */
  quantityVariance: number | null;
  costVariance: number | null;
  /** Contract minus executed. */
  remainingValue: number;
}

export function costLine(item: { quantity: number; rate: number; amount: number }, modelQty: number | null, executedQty: number): CostLine {
  const modelValue = modelQty === null ? null : roundMoney(modelQty * item.rate);
  const executedValue = roundMoney(executedQty * item.rate);
  return {
    contractQty: item.quantity, rate: item.rate, contractValue: item.amount,
    modelQty, modelValue, executedQty: roundQty(executedQty), executedValue,
    quantityVariance: modelQty === null ? null : roundQty(modelQty - item.quantity),
    costVariance: modelValue === null ? null : roundMoney(modelValue - item.amount),
    remainingValue: roundMoney(item.amount - executedValue),
  };
}

// Length units IFC files use, against the BOQ units they are compared with.
const UNIT_DIMENSION: Record<string, string> = {
  m: 'm', m2: 'm2', m3: 'm3', 'm²': 'm2', 'm³': 'm3', sqm: 'm2', cum: 'm3', lm: 'm', rm: 'm', kg: 'kg', t: 't', ton: 't',
  nr: 'nr', no: 'nr', ea: 'nr', each: 'nr', count: 'nr', mm: 'mm', mm2: 'mm2', mm3: 'mm3', ft: 'ft', ft2: 'ft2', ft3: 'ft3', g: 'g',
};

/** A warning when the model quantity's unit is unknown or differs from the BOQ unit and no factor converts it. */
export function unitWarning(boqUnit: string, modelUnits: Array<string | null>, factor: number): string | null {
  if (!modelUnits.length) return null;
  if (modelUnits.some((u) => !u)) return 'The model does not state its units (processed before units were recorded). Check the factor.';
  const want = UNIT_DIMENSION[boqUnit.toLowerCase().trim()];
  const odd = [...new Set(modelUnits as string[])].filter((u) => want && UNIT_DIMENSION[u.toLowerCase()] !== want);
  return odd.length && factor === 1 ? `Model unit ${odd.join(', ')} differs from BOQ unit ${boqUnit}; set a conversion factor.` : null;
}
