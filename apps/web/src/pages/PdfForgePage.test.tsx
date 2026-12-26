import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// pdf.js does not run in jsdom: the page list comes from this stand-in (three portrait pages).
vi.mock('../components/pdf-forge/usePdfPages', () => ({
  usePdfPages: (file: Blob | null) => (file
    ? { status: 'ready', pageCount: 3, pages: [{ aspect: 0.7 }, { aspect: 0.7 }, { aspect: 0.7 }] }
    : { status: 'idle' }),
  renderPagePreview: vi.fn(async () => ({ url: 'data:image/png;base64,', aspect: 0.7 })),
}));

vi.mock('../lib/api/pdf-forge.api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/api/pdf-forge.api')>();
  return {
    ...real,
    getPdfForgeStatus: vi.fn(async () => ({ available: true, operations: ['rotate'] })),
    runPdfForge: vi.fn(async (op: string, _o: unknown, files: File[], onStage: (s: 'uploading' | 'working', f?: number) => void) => {
      onStage('uploading', 0.5);
      onStage('working');
      if (op === 'preflight') return { kind: 'json', data: { op, result: { score: 72, issues: ['2 unembedded font(s): Arial'] } } };
      return { kind: 'file', blob: new Blob(['%PDF-edited']), filename: `${files[0].name}-${op}.pdf`, files: 1 };
    }),
    saveBlob: vi.fn(),
  };
});

import PdfForgePage from './PdfForgePage';
import * as api from '../lib/api/pdf-forge.api';

function renderPage() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/projects/peditor']}><PdfForgePage /></MemoryRouter>
    </QueryClientProvider>,
  );
}

function openPdf(name = 'YBV-SD-001 مخطط.pdf', size = 1000) {
  const file = new File(['%PDF'], name, { type: 'application/pdf' });
  Object.defineProperty(file, 'size', { value: size });
  fireEvent.change(screen.getByTestId('open-pdf'), { target: { files: [file] } });
  return file;
}

describe('Peditor', () => {
  beforeEach(() => vi.clearAllMocks());

  it('opens a PDF, shows its pages and the tools, and refuses other files or a file over the limit', async () => {
    renderPage();
    await screen.findByText(/Drop a PDF here/);
    fireEvent.change(screen.getByTestId('open-pdf'), { target: { files: [new File(['x'], 'plan.dwg')] } });
    expect(await screen.findByText(/Open a PDF file/)).toBeTruthy();
    openPdf('big.pdf', api.PDF_FORGE_MAX_UPLOAD_BYTES + 1);
    expect(await screen.findByText(/over the 25 MB limit/)).toBeTruthy();
    openPdf();
    expect(await screen.findByRole('button', { name: 'Page 3' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Rotate/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Compare revisions/ })).toBeTruthy();
  });

  it('rotates the picked pages, keeps the result as the working copy and steps back with Undo', async () => {
    renderPage();
    await screen.findByText(/Drop a PDF here/);
    const file = openPdf();
    fireEvent.click(await screen.findByRole('button', { name: 'Page 2' }));
    fireEvent.click(screen.getByRole('button', { name: /^Rotate/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Upside down' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Rotate' }).at(-1)!);
    await waitFor(() => expect(api.runPdfForge).toHaveBeenCalled());
    const [op, options, files] = vi.mocked(api.runPdfForge).mock.calls[0];
    expect(op).toBe('rotate');
    expect(options).toEqual({ degrees: 180, pages: '2' });
    expect((files as File[])[0].name).toBe(file.name);
    expect(await screen.findByText('Pages rotated.')).toBeTruthy();
    expect(screen.getByText(/1 edit, not saved until you download/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Download PDF' }));
    expect(api.saveBlob).toHaveBeenCalledWith(expect.any(Blob), 'YBV-SD-001 مخطط-edited.pdf');
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('Went back one step.')).toBeTruthy();
  });

  it('deletes the picked pages by keeping the others, and never all of them', async () => {
    renderPage();
    await screen.findByText(/Drop a PDF here/);
    openPdf();
    fireEvent.click(await screen.findByRole('button', { name: 'Page 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Page 3' }));
    fireEvent.click(screen.getByRole('button', { name: /Delete pages/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete 2 pages' }));
    await waitFor(() => expect(api.runPdfForge).toHaveBeenCalled());
    expect(vi.mocked(api.runPdfForge).mock.calls[0].slice(0, 2)).toEqual(['keep_pages', { pages: '2' }]);
  });

  it('runs the print check and shows its score and issues', async () => {
    renderPage();
    await screen.findByText(/Drop a PDF here/);
    openPdf();
    fireEvent.click(await screen.findByRole('button', { name: /Print check/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Run print check' }));
    expect(await screen.findByText('72/100')).toBeTruthy();
    expect(screen.getByText('2 unembedded font(s): Arial')).toBeTruthy();
  });

  it('removes the open file, asking first when edits would be lost, and removes a file added to a tool', async () => {
    renderPage();
    await screen.findByText(/Drop a PDF here/);
    openPdf();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove file' }));
    expect(await screen.findByText(/Drop a PDF here/)).toBeTruthy();
    openPdf();
    fireEvent.click(await screen.findByRole('button', { name: /^Rotate/ }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Rotate' }).at(-1)!);
    expect(await screen.findByText('Pages rotated.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove file' }));
    expect(screen.getByText('Your 1 edit will be lost.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    fireEvent.click(screen.getByRole('button', { name: /Join PDFs/ }));
    const add = document.querySelector('input[type=file][multiple]') as HTMLInputElement;
    fireEvent.change(add, { target: { files: [new File(['%PDF'], 'rev-b.pdf'), new File(['%PDF'], 'rev-c.pdf')] } });
    fireEvent.click(await screen.findByRole('button', { name: 'Remove rev-b.pdf' }));
    expect(screen.queryByText(/rev-b\.pdf/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Join 1 PDF' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove file' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText(/Drop a PDF here/)).toBeTruthy();
  });

  it('writes page lists Paperbat reads, with runs as ranges', () => {
    expect(api.pageSpec([1, 2, 3, 5, 8, 9])).toBe('1-3,5,8-9');
    expect(api.pageSpec([3, 1, 2])).toBe('3,1-2');
    expect(api.pagesWithout(5, new Set([2, 4]))).toEqual([1, 3, 5]);
  });
});
