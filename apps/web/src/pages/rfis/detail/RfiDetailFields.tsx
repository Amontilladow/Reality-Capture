import { RFI_IMPACT_LEVELS, RFI_IMPACT_LEVEL_LABELS, type RfiImpactLevel } from '@engineeringos/types';
import { formatDateTime } from '../../../lib/constants/issue-constants';
import { Listbox } from '../../../components/ui/Listbox';

export function InfoRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <div className="text-xs text-ink-500">{label}</div>
      <div className={`text-ink-100 font-medium ${mono ? 'font-mono text-xs' : ''}`}>{value}</div>
    </div>
  );
}

export function ImpactSummary({
  title, level, amount, currency, days, description, labels = RFI_IMPACT_LEVEL_LABELS,
}: {
  title: string;
  level?: 'no' | 'yes' | 'potential' | 'tbd';
  amount?: number;
  currency?: string;
  days?: number;
  description?: string;
  // Drawing/Model Updated uses its own field-specific wording (see
  // DRAWING_UPDATE_STATUS_LABELS) for the same 4-state values; defaults
  // to the shared cost/time label set so those two call sites don't need
  // to pass anything.
  labels?: Record<'no' | 'yes' | 'potential' | 'tbd', string>;
}) {
  const effectiveLevel = level ?? 'no';
  const showDetails = effectiveLevel !== 'no';
  return (
    <div>
      <div className="text-xs text-ink-500 mb-2">{title}</div>
      <span className={`badge ${showDetails ? 'bg-warn/15 text-warn' : 'bg-base-600 text-ink-500'}`}>
        {labels[effectiveLevel]}
      </span>
      {showDetails && (
        <div className="mt-2 text-sm text-ink-300 space-y-0">
          {amount != null && <div>{currency ? `${currency} ` : ''}{amount}</div>}
          {days != null && <div>{days} day{days === 1 ? '' : 's'}</div>}
          {description && <p className="text-xs text-ink-500 whitespace-pre-wrap">{description}</p>}
        </div>
      )}
    </div>
  );
}

// Editable counterpart to ImpactSummary, shown instead of it while
// canEditQuery is true. Amount/currency (cost) or days (time) plus a
// description only make sense once the level says there's some impact;
// same "showDetails" gate ImpactSummary already uses for display.
export function ImpactEditor({
  title, level, onLevelChange, amount, onAmountChange, currency, onCurrencyChange,
  days, onDaysChange, description, onDescriptionChange, labels = RFI_IMPACT_LEVEL_LABELS,
}: {
  title: string;
  level: RfiImpactLevel;
  onLevelChange: (level: RfiImpactLevel) => void;
  amount?: string;
  onAmountChange?: (value: string) => void;
  currency?: string;
  onCurrencyChange?: (value: string) => void;
  days?: string;
  onDaysChange?: (value: string) => void;
  description: string;
  onDescriptionChange: (value: string) => void;
  labels?: Record<RfiImpactLevel, string>;
}) {
  const showDetails = level !== 'no';
  return (
    <div>
      <div className="text-xs text-ink-500 mb-2">{title}</div>
      <Listbox aria-label="Level"
        className="field-input !py-2 text-xs w-auto"
        value={level}
        onChange={(e) => onLevelChange(e.target.value as RfiImpactLevel)}
      >
        {RFI_IMPACT_LEVELS.map((l) => (
          <option key={l} value={l}>{labels[l]}</option>
        ))}
      </Listbox>
      {showDetails && (
        <div className="mt-2 space-y-2">
          {onAmountChange && (
            <div className="flex gap-2">
              <input
                className="field-input !py-2 text-xs w-20"
                placeholder="Currency"
                value={currency ?? ''}
                onChange={(e) => onCurrencyChange?.(e.target.value)}
              />
              <input
                type="number"
                className="field-input !py-2 text-xs flex-1"
                placeholder="Estimated amount (optional)"
                value={amount ?? ''}
                onChange={(e) => onAmountChange(e.target.value)}
              />
            </div>
          )}
          {onDaysChange && (
            <input
              type="number"
              className="field-input !py-2 text-xs w-full"
              placeholder="Estimated days (optional)"
              value={days ?? ''}
              onChange={(e) => onDaysChange(e.target.value)}
            />
          )}
          <textarea
            className="field-input !py-2 text-xs w-full min-h-[50px]"
            placeholder="Description (optional)"
            value={description}
            onChange={(e) => onDescriptionChange(e.target.value)}
          />
        </div>
      )}
    </div>
  );
}

export function StampPanel({
  title, uploadedBy, dateTime, stamp,
}: {
  title: string;
  uploadedBy?: string;
  dateTime?: string;
  stamp: string;
}) {
  return (
    <div className="tick-frame bg-base-900/60 border border-base-600 rounded px-4 py-2">
      <div className="text-xs text-blueprint mb-2 font-medium">{title}</div>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-xs">
        <div>
          <div className="text-ink-500">Uploaded by</div>
          <div className="text-ink-100">{uploadedBy ?? '—'}</div>
        </div>
        <div>
          <div className="text-ink-500">Date-time</div>
          <div className="text-ink-100">{formatDateTime(dateTime)}</div>
        </div>
        <div>
          <div className="text-ink-500">Stamp</div>
          <div className="text-ink-100 font-mono">{stamp}</div>
        </div>
      </div>
    </div>
  );
}

// Five stakeholder slots, per project; live since Phase 4. A slot with no
// configured row (or while the query is loading, or if it errors, e.g. a
// viewer without the 'manage_team' permission this endpoint is gated on)
// simply renders the same placeholder as before; this never blocks or
// errors the rest of the page.
