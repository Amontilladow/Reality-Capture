// Names, document fields and workbook tables shared by the FORMA screens.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { STANDARD_EDIT_ROLES } from '@engineeringos/types';
import { apiGet, apiPost, apiPut } from '../../../lib/api/client';
import { presignedUpload } from '../../../lib/api/storage-upload';
import type { Std } from '../../../lib/forma/standards';
import type { DocInfo, Edits } from '../../../lib/forma/types';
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

export const FIELDS: [keyof DocInfo, string][] = [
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
