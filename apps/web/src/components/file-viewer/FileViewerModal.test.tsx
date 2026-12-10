import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FileViewerModal } from './FileViewerModal';

describe('FileViewerModal', () => {
  it('renders nothing when closed', () => {
    render(<FileViewerModal source={null} onClose={() => {}} />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('offers a download, without fetching, for a type it cannot preview', async () => {
    const getUrl = vi.fn(async () => 'https://storage.example/x.exe');
    const onDownload = vi.fn();
    render(<FileViewerModal source={{ filename: 'setup.exe', getUrl, onDownload }} onClose={() => {}} />);
    expect(screen.getByRole('dialog', { name: 'setup.exe' })).toBeInTheDocument();
    expect(screen.getByText(/cannot be previewed in the browser yet/i)).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole('button', { name: 'Download' })[0]);
    expect(onDownload).toHaveBeenCalled();
    expect(getUrl).not.toHaveBeenCalled();
  });

  it('shows a plain-text file as text, never as markup', async () => {
    const body = '<img src=x onerror=alert(1)> hello';
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { headers: { 'content-length': String(body.length) } })));
    render(<FileViewerModal source={{ filename: 'notes.txt', getUrl: async () => 'https://storage.example/notes.txt' }} onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText(body)).toBeInTheDocument());
    expect(document.querySelector('[role=dialog] img')).toBeNull();
    vi.unstubAllGlobals();
  });

  it('refuses a file larger than the preview limit and offers the download', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { headers: { 'content-length': String(500 * 1024 * 1024) } })));
    render(<FileViewerModal source={{ filename: 'huge.txt', getUrl: async () => 'https://storage.example/huge.txt', onDownload: () => {} }} onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText(/too large to open in the browser/i)).toBeInTheDocument());
    vi.unstubAllGlobals();
  });

  it('closes on Escape', async () => {
    const onClose = vi.fn();
    render(<FileViewerModal source={{ filename: 'setup.exe', getUrl: async () => '' }} onClose={onClose} />);
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });
});
