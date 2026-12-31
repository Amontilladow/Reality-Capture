import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RegisterSiteDrawingModal } from './RegisterSiteDrawingModal';

// Site Drawing Hub integrity hardening, Phase 8, Test 9: the exact bug
// found in the previous audit -- canSubmit required a storageKey that was
// only ever set on a SUCCESSFUL upload, but the one catch block around
// both upload and extraction couldn't tell the two failures apart, so an
// upload failure left "Register drawing" permanently disabled with a
// message implying manual entry was still possible. These tests drive the
// real component through all three outcomes and assert the button's real,
// user-facing state in each.
const api = vi.hoisted(() => ({
  uploadSiteDrawingFile: vi.fn(),
  extractSiteDrawingFields: vi.fn(),
  registerSiteDrawing: vi.fn(),
  checkSiteDrawingNumberExists: vi.fn(),
}));
vi.mock('../../lib/api/site-drawings.api', async (orig) => ({ ...(await orig<typeof import('../../lib/api/site-drawings.api')>()), ...api }));
const contractors = vi.hoisted(() => ({ listProjectContractors: vi.fn(), createProjectContractor: vi.fn() }));
vi.mock('../../lib/api/project-contractors.api', () => contractors);

function renderIt(documentCategory?: 'METHOD_STATEMENT') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <RegisterSiteDrawingModal open onClose={() => {}} projectId="project-1" documentCategory={documentCategory} />
    </QueryClientProvider>,
  );
}

// The modal renders at the top of the page (a portal), so look there.
function fileInput(): HTMLInputElement {
  return document.body.querySelector('input[type="file"]') as HTMLInputElement;
}

// A real OS "choose file" dialog filters its list by the input's `accept`
// attribute, so a mismatched file can never be selected that way at all --
// confirmed here too: @testing-library/user-event's upload() enforces the
// same filtering and simply refuses to attach a non-matching file (no
// 'change' event fires). A real HTML5 drag-and-drop has no such filter --
// the dropped file reaches react-dropzone's own `accept` validation, which
// is what actually produces a `fileRejections` entry. This helper drives
// that real path, the only one that can exercise the rejection UI at all.
function dropFile(root: HTMLElement, file: File) {
  const dataTransfer = { files: [file], items: [{ kind: 'file', type: file.type, getAsFile: () => file }], types: ['Files'] };
  fireEvent.drop(root, { dataTransfer });
}

const pdfFile = new File(['%PDF-1.4'], 'A-101.pdf', { type: 'application/pdf' });

describe('RegisterSiteDrawingModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.checkSiteDrawingNumberExists.mockResolvedValue({ exists: false });
  });

  it('upload failure: keeps the Register button disabled with an honest message and an explicit retry, never implying manual entry is possible', async () => {
    api.uploadSiteDrawingFile.mockRejectedValue(new Error('network error'));
    renderIt();

    await userEvent.upload(fileInput(), pdfFile);

    expect(await screen.findByText(/upload failed/i)).toBeInTheDocument();
    expect(screen.getByText(/this file was never actually uploaded/i)).toHaveTextContent('Reason: network error');
    expect(screen.getByRole('button', { name: 'Register drawing' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    // The old, misleading message must never appear for an upload failure.
    expect(screen.queryByText(/fill in the fields below manually/i)).not.toBeInTheDocument();
  });

  it('upload failure retried successfully: the Register button becomes enabled once the required fields are filled', async () => {
    api.uploadSiteDrawingFile.mockRejectedValueOnce(new Error('network error'));
    api.uploadSiteDrawingFile.mockResolvedValueOnce({ storageKey: 'key-1' });
    api.extractSiteDrawingFields.mockResolvedValue(null);
    renderIt();

    await userEvent.upload(fileInput(), pdfFile);
    await screen.findByRole('button', { name: 'Try again' });

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText(/couldn't read this drawing automatically/i);

    await userEvent.type(screen.getByLabelText('Drawing number'), 'A-101');
    await userEvent.type(screen.getByLabelText('Revision'), 'A');
    // Title is auto-filled from the filename on drop; already non-empty.
    expect(screen.getByRole('button', { name: 'Register drawing' })).toBeEnabled();
  });

  it('upload succeeds but extraction fails: the file is kept, manual entry is explicitly allowed, and the message says the upload itself worked', async () => {
    api.uploadSiteDrawingFile.mockResolvedValue({ storageKey: 'key-1' });
    api.extractSiteDrawingFields.mockRejectedValue(new Error('ai-service down'));
    renderIt();

    await userEvent.upload(fileInput(), pdfFile);

    expect(await screen.findByText(/auto-fill failed, but the file uploaded fine/i)).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Drawing number'), 'A-101');
    await userEvent.type(screen.getByLabelText('Revision'), 'A');
    expect(screen.getByRole('button', { name: 'Register drawing' })).toBeEnabled();
  });

  it('successful extraction: fields are pre-filled and the form is immediately ready to register', async () => {
    api.uploadSiteDrawingFile.mockResolvedValue({ storageKey: 'key-1' });
    api.extractSiteDrawingFields.mockResolvedValue({
      drawingNumber: 'A-101', drawingTitle: 'Ground Floor Plan', revisionNumber: 'B', confidence: 0.9, source: 'embedded_text',
    });
    renderIt();

    await userEvent.upload(fileInput(), pdfFile);

    expect(await screen.findByText(/fields auto-filled from the drawing/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Drawing number')).toHaveValue('A-101');
    expect(screen.getByLabelText('Title')).toHaveValue('Ground Floor Plan');
    expect(screen.getByLabelText('Revision')).toHaveValue('B');
    expect(screen.getByRole('button', { name: 'Register drawing' })).toBeEnabled();
  });

  it('unsupported file type dragged in: shows a clear rejection message instead of silently doing nothing', async () => {
    renderIt();
    const notAPdf = new File(['PK...'], 'package.rar', { type: 'application/x-rar-compressed' });

    dropFile(screen.getByRole('presentation'), notAPdf);

    expect(await screen.findByText(/"package\.rar" isn't a supported file/i)).toBeInTheDocument();
    expect(api.uploadSiteDrawingFile).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Register drawing' })).toBeDisabled();
  });

  it('never enables Register while an upload or extraction is still in progress', async () => {
    let resolveUpload: (v: { storageKey: string }) => void = () => {};
    api.uploadSiteDrawingFile.mockImplementation(() => new Promise((resolve) => { resolveUpload = resolve; }));
    renderIt();

    await userEvent.upload(fileInput(), pdfFile);
    expect(screen.getByText('Uploading…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Register drawing' })).toBeDisabled();

    api.extractSiteDrawingFields.mockResolvedValue(null);
    resolveUpload({ storageKey: 'key-1' });
    await screen.findByText('Reading the drawing…');
    expect(screen.getByRole('button', { name: 'Register drawing' })).toBeDisabled();
  });

  it('an existing drawing number is NOT blocked: the user is told the file joins that drawing as a revision', async () => {
    api.uploadSiteDrawingFile.mockResolvedValue({ storageKey: 'key-1' });
    api.extractSiteDrawingFields.mockResolvedValue(null);
    api.checkSiteDrawingNumberExists.mockResolvedValue({ exists: true, existingDrawingId: 'drawing-2', existingTitle: 'Ground Floor Plan' });
    api.registerSiteDrawing.mockResolvedValue({ id: 'drawing-2', resolution: { outcome: 'revision_added', message: 'Revision A added.' } });
    renderIt();

    await userEvent.upload(fileInput(), pdfFile);
    await screen.findByText(/couldn't read this drawing automatically/i);
    await userEvent.type(screen.getByLabelText('Drawing number'), 'A-101');
    await userEvent.type(screen.getByLabelText('Revision'), 'A');

    expect(await screen.findByTestId('existing-number-note')).toHaveTextContent(/added to that drawing as a revision, not registered as a second drawing/i);
  });

  it('when the file changed nothing (identical re-upload) the modal stays open and says so', async () => {
    api.uploadSiteDrawingFile.mockResolvedValue({ storageKey: 'key-1' });
    api.extractSiteDrawingFields.mockResolvedValue(null);
    api.checkSiteDrawingNumberExists.mockResolvedValue({ exists: true, existingDrawingId: 'drawing-2', existingTitle: 'Ground Floor Plan' });
    api.registerSiteDrawing.mockResolvedValue({ id: 'drawing-2', resolution: { outcome: 'unchanged', message: 'Identical file already stored as revision A; no duplicate revision created.' } });
    renderIt();

    await userEvent.upload(fileInput(), pdfFile);
    await screen.findByText(/couldn't read this drawing automatically/i);
    await userEvent.type(screen.getByLabelText('Drawing number'), 'A-101');
    await userEvent.type(screen.getByLabelText('Title'), 'Ground Floor Plan');
    await userEvent.type(screen.getByLabelText('Revision'), 'A');
    await userEvent.click(screen.getByRole('button', { name: 'Register drawing' }));

    expect(await screen.findByTestId('resolution-note')).toHaveTextContent(/no duplicate revision created/i);
  });

  it('allows registering once a genuinely new, unused drawing number is entered', async () => {
    api.uploadSiteDrawingFile.mockResolvedValue({ storageKey: 'key-1' });
    api.extractSiteDrawingFields.mockResolvedValue(null);
    api.checkSiteDrawingNumberExists.mockResolvedValue({ exists: false });
    renderIt();

    await userEvent.upload(fileInput(), pdfFile);
    await screen.findByText(/couldn't read this drawing automatically/i);
    await userEvent.type(screen.getByLabelText('Drawing number'), 'A-999');
    await userEvent.type(screen.getByLabelText('Revision'), 'A');

    await waitFor(() => expect(api.checkSiteDrawingNumberExists).toHaveBeenCalled());
    expect(screen.queryByText(/already in this register/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Register drawing' })).toBeEnabled();
  });

  // Projects Documents Hub, Phase 2: upload opens on the tab the user is on, and the contractor is required.
  it('opens on the current category and discipline, and sends the category, contractor and discipline', async () => {
    api.uploadSiteDrawingFile.mockResolvedValue({ storageKey: 'key-1' });
    api.extractSiteDrawingFields.mockResolvedValue(null);
    api.registerSiteDrawing.mockResolvedValue({ id: 'doc-1' });
    contractors.listProjectContractors.mockResolvedValue([{ id: '11111111-1111-4111-8111-111111111111', name: 'Al Shams Contracting', partyType: 'main_contractor', isActive: true }]);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <RegisterSiteDrawingModal open onClose={() => {}} projectId="project-1" documentCategory="MAIN_CONTRACTOR_MATERIAL" disciplineTab="MEP" />
      </QueryClientProvider>,
    );
    const shown = (combo: HTMLElement) => combo.querySelector('span > span:not([aria-hidden])')?.textContent;
    expect(shown(screen.getByRole('combobox', { name: 'Category' }))).toBe('Main Contractor Materials');
    expect(screen.getByRole('radio', { name: 'MEP' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByLabelText('Responsible subcontractor')).not.toBeInTheDocument();

    await userEvent.upload(fileInput(), pdfFile);
    await screen.findByText(/couldn't read this drawing automatically/i);
    await userEvent.type(screen.getByLabelText('Document number'), 'MAT-MEP-001');
    await userEvent.type(screen.getByLabelText('Revision'), '0');
    expect(screen.getByRole('button', { name: 'Upload document' })).toBeDisabled(); // no contractor yet
    await waitFor(() => expect(contractors.listProjectContractors).toHaveBeenCalled());
    await userEvent.click(screen.getByRole('combobox', { name: 'Main contractor' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Al Shams Contracting' }));
    expect(contractors.listProjectContractors).toHaveBeenCalledWith('project-1', 'main_contractor');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Upload document' })).toBeEnabled());
    await waitFor(() => expect(api.checkSiteDrawingNumberExists).toHaveBeenCalledWith('project-1', 'MAT-MEP-001', undefined,
      { documentCategory: 'MAIN_CONTRACTOR_MATERIAL', contractorId: '11111111-1111-4111-8111-111111111111' }));
    await userEvent.click(screen.getByRole('button', { name: 'Upload document' }));
    await waitFor(() => expect(api.registerSiteDrawing).toHaveBeenCalledWith('project-1', expect.objectContaining({
      drawingNumber: 'MAT-MEP-001', documentCategory: 'MAIN_CONTRACTOR_MATERIAL', contractorId: '11111111-1111-4111-8111-111111111111', discipline: 'MEP',
    })));
    expect(api.registerSiteDrawing.mock.calls[0][1]).not.toHaveProperty('submissionType');
  });

  it('Method Statements ask Main Contractor or Subcontractor before the contractor list', async () => {
    contractors.listProjectContractors.mockResolvedValue([]);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <RegisterSiteDrawingModal open onClose={() => {}} projectId="project-1" documentCategory="METHOD_STATEMENT" />
      </QueryClientProvider>,
    );
    expect(screen.getByRole('combobox', { name: 'Contractor' })).toBeDisabled();
    await userEvent.click(screen.getByRole('radio', { name: 'Subcontractor' }));
    expect(screen.getByRole('combobox', { name: 'Subcontractor' })).toBeEnabled();
    await waitFor(() => expect(contractors.listProjectContractors).toHaveBeenCalledWith('project-1', 'subcontractor'));
  });

  // 22 Dec 2026: Word, Excel and PowerPoint for every category except Site Drawings.
  describe('file types by category', () => {
    const wordFile = new File(['PK'], 'MS-001 Excavation.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });

    it('Site Drawings say PDF only, and refuse a Word file with a message naming what is accepted', async () => {
      renderIt();
      expect(screen.getByText(/PDF only, up to 200 MB/)).toBeInTheDocument();
      dropFile(screen.getByRole('presentation'), wordFile);
      expect(await screen.findByText(/isn't a supported file/i)).toBeInTheDocument();
      expect(api.uploadSiteDrawingFile).not.toHaveBeenCalled();
    });

    it('a Method Statement accepts Word: it is uploaded with its category, title-block reading is skipped, and the title is filled from the file name', async () => {
      api.uploadSiteDrawingFile.mockResolvedValue({ storageKey: 'key-1.docx' });
      renderIt('METHOD_STATEMENT');
      expect(screen.getByText(/PDF, Word, Excel or PowerPoint only/)).toBeInTheDocument();
      dropFile(screen.getByRole('presentation'), wordFile);
      await waitFor(() => expect(api.uploadSiteDrawingFile).toHaveBeenCalledWith('project-1', wordFile, undefined, 'METHOD_STATEMENT'));
      expect(api.extractSiteDrawingFields).not.toHaveBeenCalled();
      expect(await screen.findByDisplayValue('MS-001 Excavation')).toBeInTheDocument();
    });

    it('a Method Statement with no contractor chosen says exactly what is missing instead of a silent dead button', async () => {
      api.uploadSiteDrawingFile.mockResolvedValue({ storageKey: 'key-1.docx' });
      contractors.listProjectContractors.mockResolvedValue([]);
      renderIt('METHOD_STATEMENT');
      dropFile(screen.getByRole('presentation'), wordFile);
      await screen.findByDisplayValue('MS-001 Excavation');
      expect(screen.getByRole('button', { name: 'Upload document' })).toBeDisabled();
      expect(screen.getByTestId('submit-hint')).toHaveTextContent(/choose Main Contractor or Subcontractor|choose the contractor|pick Civil or MEP/);
      expect(screen.getByText(/not read automatically/i)).toBeInTheDocument();
    });
  });
});
