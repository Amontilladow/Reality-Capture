import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ImportDrawingsModal } from './ImportDrawingsModal';

// react-dropzone silently drops a file that fails its `accept` filter --
// it never reaches onDrop's "accepted" list, only its "fileRejections"
// one, which nothing here used to read. A real support case (a .rar
// archive, once genuinely unsupported) looked identical to a frozen
// upload button, with no way to tell "unsupported file" apart from
// "something is broken." .rar is a real supported format now (see
// rar-extraction.util.ts), so these tests use .7z as the stand-in for
// "still genuinely unsupported."
const api = vi.hoisted(() => ({ uploadImportBatch: vi.fn() }));
vi.mock('../../lib/api/site-drawings.api', async (orig) => ({ ...(await orig<typeof import('../../lib/api/site-drawings.api')>()), ...api }));
const contractors = vi.hoisted(() => ({ listProjectContractors: vi.fn(), createProjectContractor: vi.fn() }));
vi.mock('../../lib/api/project-contractors.api', () => contractors);

function renderIt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ImportDrawingsModal open onClose={() => {}} projectId="project-1" onCreated={() => {}} />
    </QueryClientProvider>,
  );
}

// A real OS "choose file" dialog filters its list by the input's `accept`
// attribute, so a mismatched file (e.g. a .7z) can never be selected that
// way at all. A real HTML5 drag-and-drop has no such filter -- the dropped
// file reaches react-dropzone's own `accept` validation, which is what
// actually produces a `fileRejections` entry. This helper drives that real
// path, the only one that can exercise the rejection UI at all.
function dropFile(root: HTMLElement, file: File) {
  const dataTransfer = { files: [file], items: [{ kind: 'file', type: file.type, getAsFile: () => file }], types: ['Files'] };
  fireEvent.drop(root, { dataTransfer });
}

describe('ImportDrawingsModal', () => {
  beforeEach(() => vi.clearAllMocks());

  it('unsupported file type dragged in (e.g. a .7z archive): shows a clear rejection message, never a silent no-op', async () => {
    renderIt();
    const sevenZFile = new File(['7z!'], 'OneDrive_1_09-11-2026.7z', { type: 'application/x-7z-compressed' });

    dropFile(screen.getByRole('presentation'), sevenZFile);

    expect(await screen.findByText(/"OneDrive_1_09-11-2026\.7z" isn't a supported file/i)).toBeInTheDocument();
    expect(screen.getByText(/only \.zip, \.rar, and \.pdf are accepted/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start import' })).toBeDisabled();
  });

  it('a supported file after a rejection: clears the rejection message and enables Start import', async () => {
    renderIt();
    const sevenZFile = new File(['7z!'], 'package.7z', { type: 'application/x-7z-compressed' });
    const zipFile = new File(['PK'], 'package.zip', { type: 'application/zip' });

    dropFile(screen.getByRole('presentation'), sevenZFile);
    expect(await screen.findByText(/isn't a supported file/i)).toBeInTheDocument();

    dropFile(screen.getByRole('presentation'), zipFile);

    expect(await screen.findByText('package.zip')).toBeInTheDocument();
    expect(screen.queryByText(/isn't a supported file/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start import' })).toBeEnabled();
    expect(api.uploadImportBatch).not.toHaveBeenCalled();
  });

  it('a .rar archive is a supported file: dragging one in enables Start import, no rejection shown', async () => {
    renderIt();
    const rarFile = new File(['Rar!'], 'OneDrive_1_09-11-2026.rar', { type: 'application/x-rar-compressed' });

    dropFile(screen.getByRole('presentation'), rarFile);

    expect(await screen.findByText('OneDrive_1_09-11-2026.rar')).toBeInTheDocument();
    expect(screen.queryByText(/isn't a supported file/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start import' })).toBeEnabled();
  });

  it('Projects Documents Hub: a Method Statements package needs the discipline, submission type and contractor, and sends them with the upload', async () => {
    const sub = { id: '22222222-2222-4222-8222-222222222222', name: 'Gulf MEP Works', partyType: 'subcontractor', isActive: true };
    contractors.listProjectContractors.mockResolvedValue([sub]);
    api.uploadImportBatch.mockResolvedValue({ id: 'batch-1' });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ImportDrawingsModal open onClose={() => {}} projectId="project-1" onCreated={() => {}} documentCategory="METHOD_STATEMENT" disciplineTab="MEP" />
      </QueryClientProvider>,
    );
    expect(screen.getByText('Import a package to Method Statements')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Package name/)).not.toBeInTheDocument();

    dropFile(screen.getByRole('presentation'), new File(['PK'], 'ms.zip', { type: 'application/zip' }));
    expect(await screen.findByText('ms.zip')).toBeInTheDocument();
    // The file alone is not enough outside Site Drawings: the contractor is part of each document's identity.
    expect(screen.getByRole('button', { name: 'Start import' })).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'MEP' })).toHaveAttribute('aria-checked', 'true');

    await userEvent.click(screen.getByRole('radio', { name: 'Subcontractor' }));
    await waitFor(() => expect(contractors.listProjectContractors).toHaveBeenCalledWith('project-1', 'subcontractor'));
    await userEvent.click(screen.getByRole('combobox', { name: 'Subcontractor' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Gulf MEP Works' }));

    const start = screen.getByRole('button', { name: 'Start import' });
    expect(start).toBeEnabled();
    await userEvent.click(start);
    await waitFor(() => expect(api.uploadImportBatch).toHaveBeenCalled());
    expect(api.uploadImportBatch.mock.calls[0][4]).toEqual({
      documentCategory: 'METHOD_STATEMENT', contractorId: sub.id, discipline: 'MEP', submissionType: 'subcontractor',
    });
  });

  it('a Site Drawings package sends no contractor scope', async () => {
    api.uploadImportBatch.mockResolvedValue({ id: 'batch-2' });
    renderIt();
    dropFile(screen.getByRole('presentation'), new File(['PK'], 'dwg.zip', { type: 'application/zip' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Start import' }));
    await waitFor(() => expect(api.uploadImportBatch).toHaveBeenCalled());
    expect(api.uploadImportBatch.mock.calls[0][4]).toEqual({});
    expect(contractors.listProjectContractors).not.toHaveBeenCalled();
  });
});
