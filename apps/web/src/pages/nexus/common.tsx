import { useRef, useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiErrorMessage } from '../../lib/api/client';
import { nexusKeys } from '../../lib/api/nexus.api';
import { showToast } from '../../store/toast.store';
import { useProjectAccess } from '../../lib/hooks/use-project-access';

/** Changing anything in NEXUS needs 'manage_project_records'; everyone else reads it. */
export const useCanManageNexus = (projectId: string) => useProjectAccess(projectId).nexusManage;

/** Entering quantities (BOQ, rules, mapping, adjustments, executed): quantity surveyors too. Approving is not. */
export const useCanEditQuantities = (projectId: string) => useProjectAccess(projectId).nexusQuantities;

/** A change to NEXUS data: reports the outcome and refreshes everything on the page that may depend on it. */
export function useNexusAction<V, R>(projectId: string, run: (v: V) => Promise<R>, done?: (r: R, v: V) => string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (r, v) => {
      if (done) showToast(done(r, v), 'success');
      void client.invalidateQueries({ queryKey: nexusKeys.all(projectId) });
    },
    onError: (e) => showToast(apiErrorMessage(e), 'danger'),
  });
}

export function FileButton({ label, accept, busy, onFile }: { label: string; accept: string; busy: boolean; onFile: (f: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={input} type="file" accept={accept} className="sr-only" aria-label={label}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f); }} />
      <button type="button" className="btn btn-primary" disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Importing…' : label}</button>
    </>
  );
}

export function Section({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="panel p-4 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <h2 className="text-base font-display font-bold">{title}</h2>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

export const Note = ({ children }: { children: ReactNode }) => <p className="text-sm text-ink-500">{children}</p>;

export function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div tabIndex={0} className="overflow-x-auto">
      <table className="w-full text-sm tabular-nums">
        <thead><tr>{head.map((h) => <th key={h} scope="col" className="px-2 py-2 text-left text-xs font-semibold text-ink-500 whitespace-nowrap">{h || <span className="sr-only">Actions</span>}</th>)}</tr></thead>
        <tbody className="[&_td]:px-2 [&_td]:py-2 [&_td]:align-top [&_tr]:border-t [&_tr]:border-base-600/60">{children}</tbody>
      </table>
    </div>
  );
}

export function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (p: number) => void }) {
  if (pages <= 1) return null;
  return (
    <div className="flex items-center justify-end gap-2 mt-4 text-sm">
      <button type="button" className="btn btn-secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
      <span className="text-ink-500">Page {page} of {pages}</span>
      <button type="button" className="btn btn-secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</button>
    </div>
  );
}

export const fmtDate = (d: string | null | undefined) => (d ? d.slice(0, 10) : '—');
export const fmtNum = (n: number | null | undefined, digits = 2) => (n === null || n === undefined ? '—' : n.toLocaleString(undefined, { maximumFractionDigits: digits }));
export const money = (n: number | null | undefined) => (n === null || n === undefined ? '—' : n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

/** Headline figures: whole units, so a large value fits its tile. */
export const moneyShort = (n: number | null | undefined) => (n === null || n === undefined ? '—' : n.toLocaleString(undefined, { maximumFractionDigits: 0 }));

export const useInput = (initial = '') => {
  const [value, set] = useState(initial);
  return { value, set, bind: { value, onChange: (e: { target: { value: string } }) => set(e.target.value) } };
};

export const DISCIPLINE_LABELS = { structural: 'Structural', architectural: 'Architectural', mep: 'MEP', interior: 'Interior design' } as const;
