import type { ReactNode } from 'react';
import {
  DOCUMENT_CATEGORIES, DOCUMENT_CATEGORY_RULES, DISCIPLINE_TAB_LABELS,
  type DocumentCategory, type DisciplineTab, type DocumentHubCounts, type ContractorPartyType,
} from '../../lib/api/site-drawings.api';
import { PARTY_LABELS } from './PartyPicker';

// Projects Documents Hub navigation: two horizontal levels (category, then the category's disciplines), each one
// sideways-scrolling row on a phone. Both levels are tab lists the keyboard can walk with the arrow keys; the
// active tab is plainly highlighted. Counts come from the server (hub-counts) and are left out until loaded.

const svg = (children: ReactNode) => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="w-5 h-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{children}</svg>
);

const CATEGORY_ICONS: Record<DocumentCategory, ReactNode> = {
  SITE_DRAWING: svg(<><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h4" /></>),
  MAIN_CONTRACTOR_MATERIAL: svg(<><path d="M4 18h16" /><path d="M6 18v-3a6 6 0 0 1 12 0v3" /><path d="M12 9V6M10 6h4" /></>),
  SUBCONTRACTOR_MATERIAL: svg(<><path d="M3 12l4-4 5 3 5-3 4 4" /><path d="M7 8v6l5 3 5-3V8" /></>),
  MAIN_CONTRACTOR_CALCULATION: svg(<><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M8 7h8M8 11h2M12 11h2M16 11h0M8 15h2M12 15h2M8 18h2M12 18h4" /></>),
  SUBCONTRACTOR_CALCULATION: svg(<><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M8 7h8M9 12h6M12 9v6M9 17h6" /></>),
  METHOD_STATEMENT: svg(<><rect x="6" y="4" width="12" height="17" rx="2" /><path d="M9 4V3h6v1M9 11l2 2 4-4M9 17h6" /></>),
};

const DISCIPLINE_ICONS: Record<DisciplineTab, ReactNode> = {
  CIVIL: svg(<><path d="M3 21h18M5 21V10l7-5 7 5v11" /><path d="M9 21v-6h6v6" /></>),
  STRUCTURAL: svg(<><path d="M4 4h16v16H4z" /><path d="M4 12h16M12 4v16" /></>),
  ARCHITECTURAL: svg(<><path d="M4 21V9l4-3v15M10 21V4h6v17M18 21v-9h2v9" /></>),
  MEP: svg(<><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2" /></>),
  ID: svg(<><path d="M4 18v-5a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3v5" /><path d="M4 18h16M6 18v2M18 18v2M7 10V7h10v3" /></>),
  OTHER: svg(<><circle cx="12" cy="12" r="9" /><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7M12 17h.01" /></>),
};

function arrowNav(e: React.KeyboardEvent<HTMLDivElement>) {
  if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
  const tabs = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
  const i = tabs.indexOf(document.activeElement as HTMLButtonElement);
  if (i < 0) return;
  e.preventDefault();
  const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
  next.focus();
  next.click();
}

export function documentsHubDisciplines(category: DocumentCategory, counts?: DocumentHubCounts): DisciplineTab[] {
  const tabs = [...DOCUMENT_CATEGORY_RULES[category].disciplines];
  // A Site Drawing whose discipline code is not recognised is never hidden: it shows under "Other".
  if (category === 'SITE_DRAWING' && (counts?.categories.SITE_DRAWING.disciplines.OTHER ?? 0) > 0) tabs.push('OTHER');
  return tabs;
}

export function DocumentsHubTabs({ category, discipline, counts, party = null, onPartyChange, onCategoryChange, onDisciplineChange }: {
  // Site Drawings only: null = All. The row shows Main Contractor and Subcontractor before the disciplines.
  party?: ContractorPartyType | null;
  onPartyChange?: (p: ContractorPartyType | null) => void;
  category: DocumentCategory;
  discipline: DisciplineTab | null;
  counts?: DocumentHubCounts;
  onCategoryChange: (c: DocumentCategory) => void;
  onDisciplineChange: (d: DisciplineTab | null) => void;
}) {
  const disciplines = documentsHubDisciplines(category, counts);
  const showParty = category === 'SITE_DRAWING' && Boolean(onPartyChange);
  const catCount = showParty && party && counts?.siteDrawingParties ? counts.siteDrawingParties[party] : counts?.categories[category];
  return (
    <div className="space-y-2">
      <div role="tablist" aria-label="Document category" className="chip-row !gap-2" onKeyDown={arrowNav}>
        {DOCUMENT_CATEGORIES.map((c) => {
          const active = c === category;
          const n = counts?.categories[c]?.total;
          return (
            <button
              key={c} type="button" role="tab" aria-selected={active} tabIndex={active ? 0 : -1}
              onClick={() => onCategoryChange(c)}
              className={`group inline-flex items-center gap-2 rounded-lg border px-4 py-2 min-h-[3.5rem] text-left text-sm font-semibold transition-colors min-w-[10.5rem] ${
                active
                  ? 'border-blueprint bg-blueprint/15 text-ink-100'
                  : 'border-base-600 bg-base-800 text-ink-300 hover:text-ink-100 hover:border-base-500'}`}
            >
              <span className={active ? 'text-blueprint' : 'text-ink-500 group-hover:text-ink-300'}>{CATEGORY_ICONS[c]}</span>
              <span className="leading-tight whitespace-normal max-w-[9rem]">{DOCUMENT_CATEGORY_RULES[c].label}</span>
              {n !== undefined && <span className={`ml-auto rounded-full px-2 text-xs tabular-nums ${active ? 'bg-blueprint/25 text-ink-100' : 'bg-base-700 text-ink-500'}`}>{n}</span>}
            </button>
          );
        })}
      </div>
      {showParty && (
        <div role="tablist" aria-label="Submitted by" className="chip-row">
          <button type="button" role="tab" aria-selected={party === null} tabIndex={party === null ? 0 : -1} onClick={() => onPartyChange!(null)} className={pill(party === null)}>
            All
            {counts && <span className="tabular-nums text-ink-500">{counts.categories.SITE_DRAWING.total}</span>}
          </button>
          {(['main_contractor', 'subcontractor'] as const).map((p) => (
            <button key={p} type="button" role="tab" aria-selected={party === p} tabIndex={party === p ? 0 : -1} onClick={() => onPartyChange!(p)} className={pill(party === p)}>
              {PARTY_LABELS[p]}
              {counts?.siteDrawingParties && <span className="tabular-nums text-ink-500">{counts.siteDrawingParties[p].total}</span>}
            </button>
          ))}
        </div>
      )}
      <div role="tablist" aria-label={`${DOCUMENT_CATEGORY_RULES[category].label} disciplines`} className="chip-row" onKeyDown={arrowNav}>
        <button
          type="button" role="tab" aria-selected={discipline === null} tabIndex={discipline === null ? 0 : -1}
          onClick={() => onDisciplineChange(null)}
          className={pill(discipline === null)}
        >
          All
          {catCount && <span className="tabular-nums text-ink-500">{catCount.total}</span>}
        </button>
        {disciplines.map((t) => {
          const active = t === discipline;
          const n = catCount?.disciplines[t] ?? (catCount ? 0 : undefined);
          return (
            <button key={t} type="button" role="tab" aria-selected={active} tabIndex={active ? 0 : -1} onClick={() => onDisciplineChange(t)} className={pill(active)}>
              <span className={active ? 'text-blueprint' : 'text-ink-500'}>{DISCIPLINE_ICONS[t]}</span>
              {DISCIPLINE_TAB_LABELS[t]}
              {n !== undefined && <span className="tabular-nums text-ink-500">{n}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const pill = (active: boolean) =>
  `inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold transition-colors ${
    active ? 'bg-blueprint/15 text-ink-100 ring-1 ring-inset ring-blueprint' : 'bg-base-800 text-ink-300 ring-1 ring-inset ring-base-600 hover:text-ink-100'}`;
