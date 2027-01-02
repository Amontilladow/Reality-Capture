import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { Std } from '../../../lib/forma/standards';
import type { DocInfo } from '../../../lib/forma/types';
import { useAuthStore } from '../../../store/auth.store';
import { DocPanel, Missing, PartyLogos, SignBlock, StandardsTable, TitleBlock } from './Doc';
import { StdNum } from './Inputs';
import userEvent from '@testing-library/user-event';
import { pick } from '../../../test/pick';

vi.mock('../../../lib/api/client', () => ({ apiGet: () => Promise.resolve({ name: 'Example Contracting', logoUrl: 'https://files.test/logo.png' }), apiPost: vi.fn((url: string) => Promise.resolve(url.endsWith('upload-url') ? { uploadUrl: 'u', storageKey: 'c1/documents/forma/a.pdf' } : {})), apiPut: vi.fn() }));
vi.mock('../../../lib/api/storage-upload', () => ({
  presignedUpload: async (_: Blob, steps: { requestUrl: () => Promise<{ storageKey: string }>; register: (key: string) => Promise<unknown> }) => steps.register((await steps.requestUrl()).storageKey),
}));
vi.mock('../../../lib/api/projects.api', () => ({
  listProjects: () => Promise.resolve({ data: [{ id: 'p1', name: 'Tower A', code: 'TA-01', clientName: 'A Client', consultantName: 'A Consultant', pmcName: 'A PMC' }] }),
}));

useAuthStore.setState({ user: { firstName: 'Sam', lastName: 'Engineer', companyRole: 'structural_engineer' } as never });

const wrap = (node: ReactNode) => render(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>);

describe('document details', () => {
  it('fills the company, the preparer and the chosen project, and prints them on the sheet', async () => {
    function Form() {
      const [doc, setDoc] = useState<DocInfo>();
      return <><DocPanel doc={doc} onChange={setDoc} /><TitleBlock doc={doc} element="Wall W1" /><SignBlock doc={doc} /></>;
    }
    wrap(<Form />);
    expect(await screen.findByDisplayValue('Example Contracting')).toBeTruthy();
    await pick(userEvent.setup(), screen.getByLabelText('Fill from an M4OS project'), 'Tower A');
    expect((screen.getByLabelText('Project number') as HTMLInputElement).value).toBe('TA-01');
    expect((screen.getByLabelText('PMC') as HTMLInputElement).value).toBe('A PMC');
    expect(screen.getByRole('cell', { name: 'A Consultant' })).toBeTruthy();
    expect(screen.getByRole('cell', { name: 'Sam Engineer' })).toBeTruthy();
    expect(screen.getByRole('cell', { name: '00' })).toBeTruthy();
  });

  it('lists what is missing and attaches a document from the list, unconfirmed', async () => {
    const onChange = vi.fn();
    wrap(<Missing onDoc={vi.fn()} blocks={[['Wind data', { confirmed: false, source: '' }, onChange], ['Done', { confirmed: true, source: 's', file: { key: 'k', name: 'n' } }, vi.fn()]]} />);
    expect(screen.getByText('Missing items (5)')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Upload document for Wind data'), { target: { files: [new File(['x'], 'wind.pdf')] } });
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledWith({ confirmed: false, source: 'wind.pdf', file: { key: 'c1/documents/forma/a.pdf', name: 'wind.pdf' } }));
  });

  it('keeps a space for each party logo and fills it from the upload', async () => {
    const onDoc = vi.fn();
    wrap(<><Missing blocks={[]} onDoc={onDoc} /><PartyLogos /></>);
    expect(document.querySelectorAll('.fm-party')).toHaveLength(3);
    fireEvent.change(screen.getByLabelText('Upload the Client logo'), { target: { files: [new File(['x'], 'client.png')] } });
    await vi.waitFor(() => expect(onDoc).toHaveBeenCalledWith({ logos: { client: { key: 'c1/documents/forma/a.pdf', name: 'client.png' } } }));
  });

  it('offers Edit to the named positions only, and logo upload to the super admin only', () => {
    const std: Std = { key: 'a.b', label: 'Density', source: 'Code X', value: 24, standard: 25 };
    const before = useAuthStore.getState().user;
    for (const [companyRole, edit, logo] of [['super_admin', true, true], ['technical_manager', true, false], ['senior_structural_engineer', true, false], ['civil_engineer', false, false], ['engineering_manager', false, false]] as const) {
      useAuthStore.setState({ user: { ...before!, companyRole } });
      const view = wrap(<><StdNum std={std} onChange={vi.fn()} /><DocPanel onChange={vi.fn()} /></>);
      expect(!!screen.queryByRole('button', { name: 'Edit Density' }), companyRole).toBe(edit);
      expect(!!screen.queryByRole('button', { name: 'Use the standard Density' }), companyRole).toBe(edit);
      expect(!!screen.queryByLabelText('Company logo file'), companyRole).toBe(logo);
      view.unmount();
    }
    useAuthStore.setState({ user: before });
  });

  it('keeps a standard value locked until Edit, then names who changed it', () => {
    const std: Std = { key: 'a.b', label: 'Density', source: 'Code X', value: 25, standard: 25 };
    const onChange = vi.fn();
    wrap(<StdNum std={std} onChange={onChange} />);
    const input = screen.getByLabelText('Density') as HTMLInputElement;
    expect(input.readOnly).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Density' }));
    expect(input.readOnly).toBe(false);
    fireEvent.change(input, { target: { value: '24' } });
    expect(onChange).toHaveBeenCalledWith(std, 24);
    wrap(<StandardsTable rows={[{ ...std, value: 24 }]} edits={{ 'a.b': { by: 'Sam Engineer', at: '2027-01-02T08:00:00Z' } }} />);
    expect(screen.getByRole('cell', { name: 'Edited by Sam Engineer, 2027-01-02' })).toBeTruthy();
  });
});
