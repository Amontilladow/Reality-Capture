import type { ContractorPartyType } from '../../lib/api/site-drawings.api';

export const PARTY_LABELS: Record<ContractorPartyType, string> = { main_contractor: 'Main Contractor', subcontractor: 'Subcontractor' };

// Site Drawings: who submitted the drawing. Main Contractor is the default for every drawing.
export function PartyPicker({ value, onChange }: { value: ContractorPartyType; onChange: (p: ContractorPartyType) => void }) {
  return (
    <>
      <span className="field-label" id="sd-party">Submitted by</span>
      <div role="radiogroup" aria-labelledby="sd-party" className="flex gap-2 flex-wrap">
        {(['main_contractor', 'subcontractor'] as const).map((p) => (
          <button key={p} type="button" role="radio" aria-checked={value === p} onClick={() => onChange(p)}
            className={`rounded-full px-4 py-2 text-xs font-semibold ring-1 ring-inset ${value === p ? 'bg-blueprint/15 text-ink-100 ring-blueprint' : 'text-ink-300 ring-base-600 hover:text-ink-100'}`}>
            {PARTY_LABELS[p]}
          </button>
        ))}
      </div>
    </>
  );
}
