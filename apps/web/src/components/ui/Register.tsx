import type { ReactNode } from 'react';
import { TONE_CLASS, type StatusTone } from '../../lib/status-tone';

// A document register in the style of Aconex or ACC (user test 19 Dec 2026:
// drawings were shown as tall cards with the status twice). One dense row
// per document: a short status code, the number on one line, the title on
// one line, and the revision and date on the right. Tap a row to open it.

/** Shortens a long document number in the middle, so the start (project and
 * originator) and the end (the sheet number) both stay readable on a phone. */
export function middleEllipsis(text: string, max = 30): string {
  if (text.length <= max) return text;
  const head = Math.ceil((max - 1) * 0.4);
  const tail = max - 1 - head;
  return `${text.slice(0, head)}…${text.slice(text.length - tail)}`;
}

/** The short code a register shows for a status. "Code B – Approved with
 * comments" → "B"; a short word stays whole ("Open", "Closed"); a longer
 * word becomes its first three letters ("Answered" → "ANS", "Submitted" →
 * "SUB"); a longer label becomes its initials ("Under review" → "UR",
 * "Revise and resubmit" → "RR"). The full label always goes with it for
 * screen readers and on hover. Kept to a few letters so the badge column is
 * the same width on every phone row and the titles line up (a full
 * "Answered" squeezed titles until words broke mid-word, 20 Dec 2026). */
export function shortStatusCode(label: string): string {
  const m = /^Code\s+(\w+)/i.exec(label);
  if (m) return m[1].toUpperCase();
  const clean = label.trim();
  if (clean.length <= 6 && !/\s/.test(clean)) return clean;
  const words = clean.split(/[\s/–-]+/).filter((w) => w && !/^(and|or|as|the|of|to|for)$/i.test(w));
  if (words.length < 2) return clean.slice(0, 3).toUpperCase();
  return words.slice(0, 3).map((w) => w[0].toUpperCase()).join('');
}

/** A short date for the right-hand column of a register row ("19 Dec"), with
 * the year only when it is not this year ("3 Mar 2025"). */
export function registerDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString('en-GB', sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
}

/** A small square status code (A, B, C, D, UR…). The full status is read out
 * to screen readers and shown on hover. */
export function CodeBadge({ code, label, tone, codeClass, dense = false }: { code: string; label: string; tone?: StatusTone; codeClass?: string; dense?: boolean }) {
  const color = codeClass ?? TONE_CLASS[tone ?? 'neutral'];
  // dense: smaller on a phone, so a register row gives its width to the number and title.
  const size = dense ? 'min-w-10 h-7 text-row-meta md:min-w-16 md:h-8 md:text-xs' : 'min-w-16 h-8 text-xs';
  return (
    <span title={label} className={`inline-flex items-center justify-center shrink-0 ${size} px-2 rounded-lg font-semibold tabular-nums ${color}`}>
      <span aria-hidden="true">{code}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

export function RegisterList({ label, children }: { label: string; children: ReactNode }) {
  return <ul aria-label={label} className="panel overflow-hidden divide-y divide-base-700/60">{children}</ul>;
}

export function RegisterRow({
  code, codeLabel, tone, codeClass, number, title, meta, onOpen, selection, trailing, flagged, badge,
}: {
  code: string; codeLabel: string;
  /** The code's color: a status tone, or the same badge classes the desktop table uses. */
  tone?: StatusTone; codeClass?: string;
  number: string; title: string;
  /** Right-hand column: revision on top, date under it. */
  meta?: { top?: string; bottom?: string };
  onOpen: () => void;
  selection?: { checked: boolean; disabled?: boolean; onToggle: () => void; label: string; title?: string };
  /** A row's own "⋯" menu, drawn after the row (ACC and Procore put a row's
   * other actions there, not as buttons across the row). */
  trailing?: ReactNode;
  /** Marks the row (overdue, cost or time impact) with a warning edge. */
  flagged?: boolean;
  /** A small status line under the title (e.g. the M4 Engineering release), so it never takes width from the number. */
  badge?: ReactNode;
}) {
  return (
    <li className={`flex items-center gap-2 pl-4 ${flagged ? 'border-l-2 border-l-warn' : ''}`}>
      {selection && (
        <input
          type="checkbox" className="shrink-0" checked={selection.checked} disabled={selection.disabled}
          onChange={selection.onToggle} aria-label={selection.label} title={selection.title}
        />
      )}
      <button type="button" onClick={onOpen} className="flex-1 min-w-0 min-h-11 flex flex-wrap md:flex-nowrap items-center gap-x-2 md:gap-x-4 pr-2 md:pr-4 py-2 text-left hover:bg-base-700/50 transition-colors">
        <CodeBadge code={code} label={codeLabel} tone={tone} codeClass={codeClass} dense />
        <span className="flex-1 min-w-0">
          {/* The whole number, never cut: a long number wraps at its hyphens,
              so a phone row grows taller rather than hiding the part that
              tells two drawings apart. On a phone the text is a step smaller
              and the title keeps to two lines (the full title opens with the
              row), so more of the register fits on one screen (24 Dec 2026). */}
          <span className="block font-mono text-row-meta md:text-xs font-semibold text-ink-300 break-words">{number}</span>
          <span className="block text-row md:text-sm text-ink-100 md:leading-snug break-words line-clamp-2 md:line-clamp-none" title={title}>{title}</span>
          {badge && <span className="block mt-2">{badge}</span>}
        </span>
        {meta && (meta.top || meta.bottom) && (
          // On a phone this is its own line under the title, which then gets the
          // full width (beside it, titles broke one word per line, 31 Dec 2026).
          <span className="basis-full pl-12 flex gap-x-4 min-w-0 md:basis-auto md:pl-0 md:block md:shrink-0 md:max-w-32 md:text-right text-row-meta md:text-xs tabular-nums">
            {meta.top && <span className="block text-ink-300 truncate" title={meta.top}>{meta.top}</span>}
            {meta.bottom && <span className="block text-ink-500 truncate" title={meta.bottom}>{meta.bottom}</span>}
          </span>
        )}
      </button>
      {trailing && <span className="shrink-0 pr-2">{trailing}</span>}
    </li>
  );
}
