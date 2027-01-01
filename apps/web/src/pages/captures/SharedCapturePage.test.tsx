import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import SharedCapturePage from './SharedCapturePage';
import * as capturesApi from '../../lib/api/captures.api';
import * as projectsApi from '../../lib/api/projects.api';
import * as shared from '../../lib/shared-photos';

vi.mock('../../lib/api/captures.api');
vi.mock('../../lib/api/projects.api');
vi.mock('../../components/layout/PageHeader', () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));

const photo = { key: 'k0', file: new File(['x'], 'PANO_20260102_093015.jpg', { type: 'image/jpeg' }) };

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><SharedCapturePage /></MemoryRouter></QueryClientProvider>);
}

describe('SharedCapturePage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    URL.createObjectURL = vi.fn(() => 'blob:preview');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(shared, 'removeSharedPhoto').mockResolvedValue();
    vi.mocked(projectsApi.listProjects).mockResolvedValue({ data: [{ id: 'p1', name: 'Tower A' }] } as never);
    vi.mocked(capturesApi.listCameraLocations).mockResolvedValue([{ id: 'loc1', name: 'Lobby', levelName: 'L3', buildingName: 'A' }] as never);
    localStorage.setItem('m4os.share.project', 'p1');
  });

  it('uploads the shared photo to the chosen place and links to BIM + Reality', async () => {
    vi.spyOn(shared, 'readSharedPhotos').mockResolvedValue([photo]);
    vi.mocked(capturesApi.uploadCapture).mockResolvedValue({ id: 'c1' } as never);
    renderPage();
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Camera location' })).toBeEnabled());
    fireEvent.click(screen.getByRole('combobox', { name: 'Camera location' }));
    fireEvent.click(await screen.findByRole('option', { name: 'A · L3 · Lobby' }));
    fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
    const link = await screen.findByRole('link', { name: 'Open in BIM + Reality' });
    expect(link).toHaveAttribute('href', '/projects/p1/reality?location=loc1&capture=c1');
    expect(capturesApi.uploadCapture).toHaveBeenCalledWith('p1', photo.file,
      expect.objectContaining({ captureType: 'photo_360', locationId: 'loc1', capturedAt: new Date(2026, 0, 2, 9, 30, 15).toISOString() }),
      expect.any(Function));
    expect(shared.removeSharedPhoto).toHaveBeenCalledWith('k0');
  });

  it('keeps the photo when the upload fails', async () => {
    vi.spyOn(shared, 'readSharedPhotos').mockResolvedValue([photo]);
    vi.mocked(capturesApi.uploadCapture).mockRejectedValue(new Error('offline'));
    renderPage();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Upload' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('still on this phone');
    expect(shared.removeSharedPhoto).not.toHaveBeenCalled();
  });

  it('says what to do when nothing was shared', async () => {
    vi.spyOn(shared, 'readSharedPhotos').mockResolvedValue([]);
    renderPage();
    expect(await screen.findByRole('status')).toHaveTextContent('No photo is waiting');
  });
});
