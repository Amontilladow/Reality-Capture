import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, configure } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import ScanSharePage from './ScanSharePage';
import * as pipeline from '../../lib/scanner/pipeline';
import { buildScanPdf } from '../../lib/scanner/pdf';
import { createOcrEngine } from '../../lib/scanner/ocr';
import { shareHandoff } from '../../lib/share/handoff';

configure({ asyncUtilTimeout: 8000 });

const fakeCanvas = { width: 100, height: 140, toDataURL: () => 'data:image/jpeg;base64,AA' };
const corners = { topLeft: { x: 0, y: 0 }, topRight: { x: 1, y: 0 }, bottomRight: { x: 1, y: 1 }, bottomLeft: { x: 0, y: 1 } };

vi.mock('../../lib/scanner/pipeline', async (orig) => ({
  ...(await orig<typeof import('../../lib/scanner/pipeline')>()),
  decodeToCanvas: vi.fn(), detectPage: vi.fn(), cropToCanvas: vi.fn(), canvasToBlob: vi.fn(), renderPage: vi.fn(),
}));
vi.mock('../../lib/scanner/pdf', () => ({ buildScanPdf: vi.fn(async () => new Uint8Array(2048)) }));
vi.mock('../../lib/scanner/ocr', async (orig) => ({ ...(await orig<typeof import('../../lib/scanner/ocr')>()), createOcrEngine: vi.fn() }));
const permissions = { add: false };
vi.mock('../../lib/hooks/use-document-permissions', () => ({ useDocumentPermissions: () => permissions }));
vi.mock('../../components/site-drawings/RegisterSiteDrawingModal', () => ({
  RegisterSiteDrawingModal: (p: { initialFile: File; projectId: string; onRegistered: () => void; onClose: () => void }) => (
    <button type="button" onClick={() => { p.onRegistered(); p.onClose(); }}>register {p.initialFile.name} in {p.projectId}</button>
  ),
}));
vi.mock('../../components/scan/CornerConfirm', () => ({
  CornerConfirm: (p: { title: string; discardLabel: string; applyLabel: string; onDiscard: () => void; onApply: (c: object, s: object) => void }) => (
    <div role="dialog" aria-label="Confirm borders">
      {p.title}
      <button type="button" onClick={p.onDiscard}>{p.discardLabel}</button>
      <button type="button" onClick={() => p.onApply({ topLeft: { x: 5, y: 5 } }, fakeCanvas)}>{p.applyLabel}</button>
    </div>
  ),
}));
vi.mock('../../lib/share/handoff', () => ({ shareHandoff: { put: vi.fn() } }));
vi.mock('../../components/scan/LiveScanModal', () => ({ LiveScanModal: (p: { open: boolean }) => (p.open ? <div>live scan modal</div> : null) }));
vi.mock('../../components/qr/QrReaderModal', () => ({ QrReaderModal: (p: { open: boolean }) => (p.open ? <div>qr reader modal</div> : null) }));

const words = [{ text: 'مرحبا', x0: 0, y0: 0, x1: 50, y1: 20 }];
const read = vi.fn(async () => words);
const close = vi.fn(async () => undefined);

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/projects/p1/scan']}>
      <Routes>
        <Route path="/projects/:projectId/scan" element={<ScanSharePage />} />
        <Route path="/projects/share" element={<div>share page</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

function upload(files: File[]) {
  fireEvent.change(screen.getByLabelText('Upload photos to scan'), { target: { files } });
}
const photo = (name = 'p.jpg', type = 'image/jpeg') => new File(['x'], name, { type });

describe('ScanSharePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(pipeline.decodeToCanvas).mockResolvedValue(fakeCanvas as never);
    vi.mocked(pipeline.detectPage).mockResolvedValue({ corners, found: true } as never);
    vi.mocked(pipeline.cropToCanvas).mockResolvedValue(fakeCanvas as never);
    vi.mocked(pipeline.canvasToBlob).mockImplementation(async () => new Blob(['jpg']));
    vi.mocked(pipeline.renderPage).mockResolvedValue(fakeCanvas as never);
    vi.mocked(createOcrEngine).mockResolvedValue({ read, close });
    permissions.add = false;
    localStorage.clear();
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
  });

  it('starts empty and explains that nothing is uploaded', () => {
    renderPage();
    expect(screen.getByText('No pages yet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Download PDF/ })).toBeNull();
  });

  it('rejects files that are not photos', async () => {
    renderPage();
    upload([new File(['x'], 'notes.txt', { type: 'text/plain' })]);
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose photos (JPG, PNG or WebP).');
  });

  it('adds photos as straightened pages, trimming the detected edge', async () => {
    renderPage();
    upload([photo('a.jpg'), photo('b.png', '')]);
    expect(await screen.findByText(/^2 pages\. Tap a page/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download PDF (2)' })).toBeInTheDocument();
    expect(pipeline.cropToCanvas).toHaveBeenCalledWith(fakeCanvas, corners, 0.005);
    // The last added page is selected.
    expect(screen.getByRole('button', { name: 'Page 2' })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('button', { name: 'Move later' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save to Documents Hub' })).toBeNull(); // no add permission
    expect(screen.getByRole('button', { name: 'Move earlier' })).not.toBeDisabled();
  });

  it('asks to confirm the borders of each new photo, and re-straightens along moved ones', async () => {
    renderPage();
    upload([photo(), photo()]);
    const dialog = await screen.findByRole('dialog', { name: 'Confirm borders' });
    expect(dialog).toHaveTextContent('Page 1 of 2');
    fireEvent.click(screen.getByRole('button', { name: 'Use page' }));
    await waitFor(() => expect(pipeline.cropToCanvas).toHaveBeenLastCalledWith(fakeCanvas, { topLeft: { x: 5, y: 5 } }));
    expect(screen.getByRole('dialog', { name: 'Confirm borders' })).toHaveTextContent('Page 2 of 2');
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(screen.queryByRole('dialog', { name: 'Confirm borders' })).toBeNull();
    expect(screen.getByText('1 page. Tap a page to edit it.')).toBeInTheDocument();
  });

  it('warns when a page has no clear edges and uses the whole photo', async () => {
    vi.mocked(pipeline.detectPage).mockResolvedValue({ corners, found: false } as never);
    renderPage();
    upload([photo()]);
    expect(await screen.findByText('Page edges were not found on this photo. Use Adjust corners to crop it.')).toBeInTheDocument();
    expect(pipeline.cropToCanvas).toHaveBeenCalledWith(fakeCanvas, corners, 0);
  });

  it('switches the look of a page and rotates it', async () => {
    renderPage();
    upload([photo()]);
    const bw = await screen.findByRole('button', { name: 'B&W' });
    expect(screen.getByRole('button', { name: 'Auto' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(bw);
    expect(bw).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Rotate left' }));
    await waitFor(() => expect(pipeline.renderPage).toHaveBeenCalledWith(expect.anything(), 'bw', 3, 160));
  });

  it('deletes the selected page and selects its neighbour', async () => {
    renderPage();
    upload([photo('a.jpg'), photo('b.jpg')]);
    await screen.findByText(/^2 pages\. Tap a page/);
    fireEvent.click(screen.getByRole('button', { name: 'Delete page' }));
    expect(screen.getByText('1 page. Tap a page to edit it.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Page 1' })).toHaveAttribute('aria-current', 'true');
  });

  it('downloads the PDF under a safe file name and reports its size', async () => {
    renderPage();
    upload([photo()]);
    await screen.findByText('1 page. Tap a page to edit it.');
    fireEvent.change(screen.getByRole('textbox', { name: 'File name' }), { target: { value: 'Site/Report#1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Download PDF (1)' }));
    expect(await screen.findByText('SiteReport1.pdf downloaded (1 page, 0.0 MB).')).toBeInTheDocument();
    expect(buildScanPdf).toHaveBeenCalledWith([expect.objectContaining({ width: 100, height: 140, words })], { title: 'SiteReport1' });
    expect(createOcrEngine).toHaveBeenCalledWith('eng+ara');
    expect(URL.createObjectURL).toHaveBeenCalled();
  });

  it('hands the PDF to Share and moves there', async () => {
    renderPage();
    upload([photo()]);
    await screen.findByText('1 page. Tap a page to edit it.');
    fireEvent.change(screen.getByRole('textbox', { name: 'File name' }), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Share as a link' }));
    expect(await screen.findByText('share page')).toBeInTheDocument();
    const [files] = vi.mocked(shareHandoff.put).mock.calls[0];
    expect((files as File[])[0].name).toBe('Scan.pdf');
    expect((files as File[])[0].type).toBe('application/pdf');
  });

  it('shows the error when a photo cannot be read', async () => {
    vi.mocked(pipeline.decodeToCanvas).mockRejectedValue(new Error('Unsupported HEIC'));
    renderPage();
    upload([photo()]);
    expect(await screen.findByRole('alert')).toHaveTextContent('Unsupported HEIC');
    expect(screen.getByText('No pages yet')).toBeInTheDocument();
  });

  it('opens the live scan and QR reader modals', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Scan with camera' }));
    expect(screen.getByText('live scan modal')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Read QR code' }));
    expect(screen.getByText('qr reader modal')).toBeInTheDocument();
  });

  async function addOnePage() {
    renderPage();
    upload([photo()]);
    await screen.findByText('1 page. Tap a page to edit it.');
  }

  it('saves to the Documents Hub through the registration form, for people who may add documents', async () => {
    permissions.add = true;
    await addOnePage();
    fireEvent.change(screen.getByRole('textbox', { name: 'File name' }), { target: { value: 'محضر الموقع' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save to Documents Hub' }));
    fireEvent.click(await screen.findByRole('button', { name: 'register محضر الموقع.pdf in p1' }));
    expect(screen.getByRole('link', { name: 'Open the Hub' })).toHaveAttribute('href', '/projects/p1/site-drawings');
  });

  it('ignores saved settings it does not know, instead of failing every export', async () => {
    localStorage.setItem('m4os.scan.prefs', JSON.stringify({ language: 'xxx', quality: 'huge', ocr: 'yes' }));
    await addOnePage();
    fireEvent.click(screen.getByRole('button', { name: 'Download PDF (1)' }));
    await waitFor(() => expect(createOcrEngine).toHaveBeenLastCalledWith('eng+ara'));
  });

  it('reads each page once, and not at all when OCR is off', async () => {
    await addOnePage();
    const download = screen.getByRole('button', { name: 'Download PDF (1)' });
    fireEvent.click(download);
    await screen.findByText(/downloaded/);
    await waitFor(() => expect(download).not.toBeDisabled());
    fireEvent.click(download);
    await waitFor(() => expect(buildScanPdf).toHaveBeenCalledTimes(2));
    expect(read).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(download).not.toBeDisabled());
    fireEvent.click(screen.getByRole('checkbox', { name: 'Make text searchable (OCR)' }));
    fireEvent.click(download);
    await waitFor(() => expect(buildScanPdf).toHaveBeenCalledTimes(3));
    expect(vi.mocked(buildScanPdf).mock.calls[2][0][0].words).toBeUndefined();
  });

  it('can cancel text reading and keeps the pages', async () => {
    vi.mocked(createOcrEngine).mockReturnValue(new Promise(() => undefined));
    await addOnePage();
    fireEvent.click(screen.getByRole('button', { name: 'Download PDF (1)' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(await screen.findByText('Cancelled. Your pages are still here.')).toBeInTheDocument();
    expect(buildScanPdf).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Page 1' })).toBeInTheDocument();
  });

  it('reports a text engine that cannot load', async () => {
    vi.mocked(createOcrEngine).mockRejectedValue(new Error('Could not load the language data'));
    await addOnePage();
    fireEvent.click(screen.getByRole('button', { name: 'Download PDF (1)' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the language data');
  });

  it('downloads one page as a JPG', async () => {
    await addOnePage();
    fireEvent.click(screen.getByRole('button', { name: 'Download image' }));
    expect(await screen.findByText(/\.jpg downloaded \(1 page/)).toBeInTheDocument();
  });
});
