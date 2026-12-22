import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const fmt = (id: string, name: string, category: string, extensions = [id]) => ({ id, name, category, extensions });

vi.mock('../lib/api/convert.api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/api/convert.api')>();
  return {
    ...real,
    getConvertFormats: vi.fn(async () => ({
      available: true,
      formats: [fmt('dwg', 'DWG', 'cad'), fmt('pdf', 'PDF', 'pdf'), fmt('png', 'PNG', 'image'), fmt('mp4', 'MP4', 'video'), fmt('tga', 'TGA', 'image')],
    })),
    getConvertTargets: vi.fn(async (id: string) => ({
      source: fmt(id, id.toUpperCase(), 'cad'),
      targets: id === 'mp4' ? [] : [fmt('pdf', 'PDF', 'pdf'), fmt('png', 'PNG', 'image'), fmt('tga', 'TGA', 'image')],
    })),
    convertFile: vi.fn(async (_file: File, target: string, onStage: (s: 'uploading' | 'converting', f?: number) => void) => {
      onStage('uploading', 0.5);
      onStage('converting');
      return { blob: new Blob(['%PDF']), filename: `مخطط.${target}`, files: 1 };
    }),
    saveConverted: vi.fn(),
  };
});

import ConverterPage from './ConverterPage';
import * as api from '../lib/api/convert.api';

function renderPage() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/projects/converter']}><ConverterPage /></MemoryRouter>
    </QueryClientProvider>,
  );
}

function pick(name: string, size = 1000) {
  const file = new File(['x'.repeat(10)], name);
  Object.defineProperty(file, 'size', { value: size });
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [file] } });
  return file;
}

describe('Magical converter', () => {
  beforeEach(() => vi.clearAllMocks());

  it('offers the formats the server can make, converts and downloads', async () => {
    renderPage();
    await screen.findByText(/Drop a file here/);
    const file = pick('مخطط.dwg');
    expect(await screen.findByRole('button', { name: 'PDF' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'TGA' })).toBeNull();      // rarer formats wait behind "Show all"
    fireEvent.click(screen.getByRole('button', { name: 'Show all 3 formats' }));
    expect(screen.getByRole('button', { name: 'TGA' })).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'PDF' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Convert to PDF' }));
    expect(await screen.findByText('Converted')).toBeTruthy();
    expect(api.convertFile).toHaveBeenCalledWith(file, 'pdf', expect.any(Function));
    expect(api.saveConverted).toHaveBeenCalledTimes(1);
    expect(screen.getByText('مخطط.pdf')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download PDF' })).toBeTruthy();
  });

  it('says when a file type is unknown or has nothing it can become here', async () => {
    renderPage();
    await screen.findByText(/Drop a file here/);
    pick('notes.xyz');
    expect(await screen.findByText('This type of file is not supported')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Change file' }));
    pick('clip.mp4');
    expect(await screen.findByText('MP4 files cannot be converted here yet')).toBeTruthy();
  });

  it('refuses a file over the size limit before uploading', async () => {
    renderPage();
    await screen.findByText(/Drop a file here/);
    pick('huge.pdf', api.CONVERT_MAX_UPLOAD_BYTES + 1);
    expect(await screen.findByText(/over the 20 MB limit/)).toBeTruthy();
    await waitFor(() => expect(api.getConvertTargets).not.toHaveBeenCalled());
  });

  it('says the file is deleted after converting, with no third-party credit on screen', async () => {
    renderPage();
    expect(await screen.findByText('Your file is deleted from the server as soon as it is converted.')).toBeTruthy();
    expect(screen.queryByText(/Filee/)).toBeNull();
  });
});
