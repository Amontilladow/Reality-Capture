import { useEffect } from 'react';
import { listProjects } from '../../../lib/api/projects.api';
import type { Project } from '@engineeringos/types';
// Names, document fields and workbook tables shared by the FORMA screens.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { STANDARD_EDIT_ROLES } from '@engineeringos/types';
import { apiGet, apiPost, apiPut } from '../../../lib/api/client';
import { presignedUpload } from '../../../lib/api/storage-upload';
import type { Std } from '../../../lib/forma/standards';
import type { Confirmable, DocInfo, Edits, Party } from '../../../lib/forma/types';
import type { Table } from '../../../lib/forma/workbook';
import { useAuthStore } from '../../../store/auth.store';

const today = () => new Date().toLocaleDateString('en-CA');
const day = (at: string) => new Date(at).toLocaleDateString('en-CA');

export function useUserName(): string {
  const user = useAuthStore((s) => s.user);
  return [user?.firstName, user?.lastName].filter(Boolean).join(' ') || user?.email || 'Unknown user';
}

export function useCompany() {
  return useQuery({ queryKey: ['company'], queryFn: () => apiGet<{ name: string; logoUrl?: string }>('/company') }).data;
}

export function useCompanyName(): string {
  return useCompany()?.name ?? '';
}

export function useCanEditStandards(): boolean {
  const role = useAuthStore((s) => s.user?.companyRole);
  return !!role && STANDARD_EDIT_ROLES.includes(role);
}

/** Super admin only (the server enforces it): store the company logo and show it at once. */
export function useLogoUpload(): ((file: File) => Promise<void>) | null {
  const isSuperAdmin = useAuthStore((s) => s.user?.companyRole === 'super_admin');
  const queries = useQueryClient();
  if (!isSuperAdmin) return null;
  return async (file) => {
    await presignedUpload(file, {
      requestUrl: () => apiPost<{ uploadUrl: string; storageKey: string }>('/company/logo/upload-url', { filename: file.name, sizeBytes: file.size }),
      register: (storageKey) => apiPut('/company/logo', { storageKey }),
    });
    await queries.invalidateQueries({ queryKey: ['company'] });
  };
}

export type TextField = Exclude<keyof DocInfo, 'logos'>;

export const FIELDS: [TextField, string][] = [
  ['projectName', 'Project name'], ['projectNumber', 'Project number'], ['documentNumber', 'Document number'], ['revision', 'Revision'], ['date', 'Date'],
  ['client', 'Client'], ['consultant', 'Consultant'], ['pmc', 'PMC'], ['mainContractor', 'Main contractor'], ['subcontractor', 'Subcontractor'],
  ['checkedBy', 'Checked by'], ['approvedBy', 'Approved by'],
];

export const filled = (doc: DocInfo = {}): DocInfo => ({ ...doc, revision: doc.revision ?? '00', date: doc.date || today() });

export const editedBy = (s: Std, edits?: Edits) => {
  if (s.value === s.standard) return '';
  const e = edits?.[s.key];
  return e ? `Edited by ${e.by}, ${day(e.at)}` : 'Differs from standard; editor not recorded';
};

/** The same details and record as the first sheets of a workbook. */
export function useDocTables(): (doc: DocInfo | undefined, rows: Std[], edits?: Edits) => Table[] {
  const company = useCompanyName();
  const user = useUserName();
  return (doc, rows, edits) => {
    const d: DocInfo = filled(doc);
    return [
      { name: 'Document', headers: ['Item', 'Value'], widths: [24, 60], rows: [['Company', company], ['Prepared by', user], ...FIELDS.map(([k, label]): [string, string] => [label, d[k] ?? ''])] },
      { name: 'Standard values', headers: ['Value', 'Source', 'Standard', 'Used', 'Edited'], widths: [44, 24, 12, 12, 44], rows: rows.map((s) => [s.label, s.source, s.standard, s.value, editedBy(s, edits)]) },
    ];
  };
}

export const FILE_ACCEPT = '.pdf,.png,.jpg,.jpeg,.xlsx,.docx';

export async function uploadSupport(file: File): Promise<NonNullable<Confirmable['file']>> {
  return presignedUpload(file, {
    requestUrl: () => apiPost<{ uploadUrl: string; storageKey: string }>('/products/forma/files/upload-url', { filename: file.name, sizeBytes: file.size }),
    register: async (storageKey) => {
      await apiPost('/products/forma/files', { storageKey });
      return { key: storageKey, name: file.name };
    },
  });
}

const supportUrl = (file: NonNullable<Confirmable['file']>) =>
  apiGet<{ url: string }>('/products/forma/files/url', { params: { key: file.key, name: file.name } }).then((r) => r.url);

export async function openSupport(file: NonNullable<Confirmable['file']>): Promise<void> {
  window.location.assign(await supportUrl(file));
}

/** The M4OS project being worked on: chosen once in FORMA, filled into every tool. */
const CHOICE = 'forma.projectId';
export const chosenProject = () => localStorage.getItem(CHOICE) ?? '';
export const chooseProject = (id: string) => localStorage.setItem(CHOICE, id);

export function useProjects() {
  return useQuery({ queryKey: ['projects', 'forma'], queryFn: () => listProjects({ perPage: 200 }) }).data?.data ?? [];
}

/** The document details with the project's number and parties. Another project has other parties, so its logos go. */
export function fromProject(doc: DocInfo | undefined, p: Project): DocInfo {
  const shown = filled(doc);
  return {
    ...shown, projectId: p.id, logos: p.id === shown.projectId ? shown.logos : undefined, projectName: p.name, projectNumber: p.code ?? '', client: p.clientName ?? '',
    consultant: p.consultantName ?? '', pmc: p.pmcName ?? '', mainContractor: p.mainContractor ?? '', subcontractor: p.subcontractor ?? '',
  };
}

/** Fills a design from the chosen project. What the engineer types afterwards stays. */
export function useChosenProject(doc: DocInfo | undefined, onChange: (doc: DocInfo) => void) {
  const project = useProjects().find((p) => p.id === chosenProject());
  useEffect(() => {
    if (project && doc?.projectId !== project.id) onChange(fromProject(doc, project));
  });
}

const NEEDED: [TextField, string][] = [['projectName', 'project name'], ['projectNumber', 'project number'], ['client', 'client'], ['consultant', 'consultant'], ['checkedBy', 'checker']];

/** What the report still lacks, apart from the calculation data. */
export function useReportGaps(doc?: DocInfo) {
  const company = useCompany();
  const fields = NEEDED.filter(([k]) => !doc?.[k]?.trim()).map(([, label]) => label);
  const noLogo = !!company && !company.logoUrl;
  const parties = PARTIES.filter(([party]) => !doc?.logos?.[party]);
  return { fields, noLogo, parties, count: parties.length + (fields.length ? 1 : 0) + (noLogo ? 1 : 0) };
}

/** Blocks of values not yet confirmed or without their document. */
export const openBlocks = <T extends [string, Confirmable, ...unknown[]]>(blocks: T[]) => blocks.filter(([, v]) => !v.confirmed || !v.file);

export const PARTIES: [Party, string][] = [['client', 'Client'], ['consultant', 'Consultant'], ['mainContractor', 'Main contractor']];

export function useSupportImage(file: Confirmable['file']): string | undefined {
  // The link is short lived, so it is asked for again well before it runs out.
  return useQuery({ queryKey: ['forma-file', file?.key], queryFn: () => supportUrl(file!), enabled: !!file, staleTime: 5 * 60_000, refetchInterval: 5 * 60_000 }).data;
}

/** What the report says about the data behind a block of values. */
export const sourceLine = (v: Confirmable) =>
  `${v.confirmed && v.source.trim() ? 'Confirmed:' : 'UNCONFIRMED.'} ${v.source}${v.file && v.file.name !== v.source ? ` (attached: ${v.file.name})` : ''}`;
