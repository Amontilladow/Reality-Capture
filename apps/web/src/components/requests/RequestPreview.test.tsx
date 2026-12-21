import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { fetchRequestPdf, downloadRequestPdf, render2 } = vi.hoisted(() => ({
  fetchRequestPdf: vi.fn(async (id: string) => { void id; return new ArrayBuffer(8); }),
  downloadRequestPdf: vi.fn(),
  render2: vi.fn(() => ({ promise: Promise.resolve() })),
}));
vi.mock('../../lib/api/requests.api', () => ({ fetchRequestPdf, downloadRequestPdf }));
vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: {},
  getDocument: () => ({ promise: Promise.resolve({ numPages: 2, destroy: vi.fn(), getPage: async () => ({ getViewport: ({ scale }: { scale: number }) => ({ width: 595 * scale, height: 842 * scale }), render: render2 }) }) }),
}));
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: 'worker.js' }));

import { RequestPreview } from './RequestPreview';

describe('request form preview', () => {
  it('shows every page of the form in the page itself, without downloading anything', async () => {
    HTMLCanvasElement.prototype.getContext = (() => ({})) as never;
    render(<QueryClientProvider client={new QueryClient()}><RequestPreview id="r1" version="v1" /></QueryClientProvider>);
    await waitFor(() => expect(screen.getAllByRole('img', { name: /Form page/ })).toHaveLength(2));
    expect(fetchRequestPdf).toHaveBeenCalledWith('r1');
    expect(render2).toHaveBeenCalledTimes(2);
    expect(downloadRequestPdf).not.toHaveBeenCalled();
  });
});
