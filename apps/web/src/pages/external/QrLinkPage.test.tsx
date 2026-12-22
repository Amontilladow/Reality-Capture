import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import QrLinkPage from './QrLinkPage';
import * as qrApi from '../../lib/api/qr-links.api';
import { useAuthStore } from '../../store/auth.store';

vi.mock('../../lib/api/qr-links.api', () => ({
  openQrLink: vi.fn(),
  fetchQrFileBlob: vi.fn(),
  publicQrFileUrl: (token: string, inline: boolean) => `/api/public/qr/${token}/file${inline ? '?inline=1' : ''}`,
}));

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/q/tok1']}>
        <Routes><Route path="/q/:token" element={<QrLinkPage />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const drawing = {
  kind: 'site_drawing', title: 'GF Slab Layout', drawingNumber: 'YBV-STR-101', revision: 'C', statusLabel: 'IFC',
  outOfDate: true, scannedRevision: 'B', expiresAt: '2027-01-31T00:00:00Z',
};

describe('QrLinkPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({ accessToken: null, isHydrated: true });
  });

  it('waits for the session before opening and marks the page noindex', () => {
    useAuthStore.setState({ isHydrated: false });
    renderPage();
    expect(screen.getByText('Opening…')).toBeInTheDocument();
    expect(qrApi.openQrLink).not.toHaveBeenCalled();
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('noindex, nofollow');
  });

  it('asks a signed-out visitor to sign in for a members-only link', async () => {
    vi.mocked(qrApi.openQrLink).mockResolvedValue({ requiresLogin: true });
    renderPage();
    expect(await screen.findByText('This file is shared with M4OS users only.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in to open it' })).toHaveAttribute('href', '/login');
    expect(qrApi.openQrLink).toHaveBeenCalledWith('tok1', false);
  });

  it('shows a drawing with its stamp details, out-of-date notice and public links', async () => {
    vi.mocked(qrApi.openQrLink).mockResolvedValue({ requiresLogin: false, info: drawing } as never);
    renderPage();
    expect(await screen.findByRole('heading', { name: 'GF Slab Layout' })).toBeInTheDocument();
    expect(screen.getByText('Drawing')).toBeInTheDocument();
    expect(screen.getByText('YBV-STR-101')).toBeInTheDocument();
    expect(screen.getByText('IFC')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('revision B. Revision C is now current');
    expect(screen.getByRole('link', { name: 'Open' })).toHaveAttribute('href', '/api/public/qr/tok1/file?inline=1');
    expect(screen.getByRole('link', { name: 'Download' })).toHaveAttribute('href', '/api/public/qr/tok1/file');
    expect(screen.getByText(/This link works until/)).toBeInTheDocument();
    expect(document.title).toMatch(/GF Slab Layout/);
  });

  it('shows a Projects Documents Hub document with its category, number and contractor', async () => {
    vi.mocked(qrApi.openQrLink).mockResolvedValue({ requiresLogin: false, info: {
      ...drawing, title: 'Excavation method', drawingNumber: 'MS-01', documentCategory: 'METHOD_STATEMENT', categoryLabel: 'Method Statements',
      contractorName: 'M4 MEP', statusLabel: 'Code A: Approved',
    } } as never);
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Excavation method' })).toBeInTheDocument();
    expect(screen.getByText('Method Statements')).toBeInTheDocument();
    expect(screen.getByText('Document number')).toBeInTheDocument();
    expect(screen.getByText('M4 MEP')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('when the document was at revision B');
    expect(screen.queryByText('Drawing')).toBeNull();
  });

  it('shows a library document with its version and no drawing stamp note', async () => {
    vi.mocked(qrApi.openQrLink).mockResolvedValue({ requiresLogin: false, info: { kind: 'library_document', title: 'Spec', version: '3' } } as never);
    renderPage();
    expect(await screen.findByText('Version 3')).toBeInTheDocument();
    expect(screen.getByText('Document')).toBeInTheDocument();
    expect(screen.queryByText(/status stamp/)).toBeNull();
  });

  it('shows the API error', async () => {
    vi.mocked(qrApi.openQrLink).mockRejectedValue(new Error('This link has expired'));
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('This link has expired');
  });

  it('for a signed-in user, follows a JSON file address on Download', async () => {
    useAuthStore.setState({ accessToken: 't' });
    vi.mocked(qrApi.openQrLink).mockResolvedValue({ requiresLogin: false, info: { ...drawing, outOfDate: false } } as never);
    const blob = new Blob([JSON.stringify({ data: { url: 'https://files/x.pdf' } })], { type: 'application/json' });
    vi.mocked(qrApi.fetchQrFileBlob).mockResolvedValue({ blob, fileName: 'x.pdf' });
    const assign = vi.fn();
    const original = window.location;
    Object.defineProperty(window, 'location', { configurable: true, value: { ...original, assign } });
    try {
      renderPage();
      fireEvent.click(await screen.findByRole('button', { name: 'Download' }));
      await waitFor(() => expect(assign).toHaveBeenCalledWith('https://files/x.pdf'));
      expect(qrApi.openQrLink).toHaveBeenCalledWith('tok1', true);
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original });
    }
  });

  it('reports a JSON answer with no file address', async () => {
    useAuthStore.setState({ accessToken: 't' });
    vi.mocked(qrApi.openQrLink).mockResolvedValue({ requiresLogin: false, info: { ...drawing, outOfDate: false } } as never);
    vi.mocked(qrApi.fetchQrFileBlob).mockResolvedValue({ blob: new Blob(['{}'], { type: 'application/json' }), fileName: 'x' });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Download' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No file address was returned');
  });

  it('downloads a binary file through an object URL', async () => {
    useAuthStore.setState({ accessToken: 't' });
    vi.mocked(qrApi.openQrLink).mockResolvedValue({ requiresLogin: false, info: { ...drawing, outOfDate: false } } as never);
    vi.mocked(qrApi.fetchQrFileBlob).mockResolvedValue({ blob: new Blob(['%PDF'], { type: 'application/pdf' }), fileName: 'slab.pdf' });
    const createObjectURL = vi.fn(() => 'blob:1');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Download' }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(createObjectURL).toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
    click.mockRestore();
    vi.unstubAllGlobals();
  });
});
