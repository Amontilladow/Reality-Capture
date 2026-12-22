import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Viewer360 from './Viewer360';
import * as capturesApi from '../../lib/api/captures.api';
import * as projectsApi from '../../lib/api/projects.api';

vi.mock('../../lib/api/captures.api', () => ({ getViewerData: vi.fn(), getCapture: vi.fn() }));
vi.mock('../../lib/api/projects.api', () => ({ getHierarchy: vi.fn() }));
vi.mock('../../components/viewer/ThreeJsViewer', () => ({
  ThreeJsViewer: ({ imageUrl, hotspots, onHotspotClick }: { imageUrl: string; hotspots: { id: string; label?: string }[]; onHotspotClick: (h: unknown) => void }) => (
    <div>
      <p>Panorama {imageUrl}</p>
      {hotspots.map((h) => <button key={h.id} onClick={() => onHotspotClick(h)}>Hotspot {h.id}</button>)}
    </div>
  ),
}));

const captures = [
  { id: 'c1', title: 'Week 1', capturedAt: '2026-12-01T00:00:00Z', previewUrl: 'https://x/c1-preview.jpg' },
  { id: 'c2', title: 'Week 2', capturedAt: '2026-12-08T00:00:00Z', thumbnailUrl: 'https://x/c2-thumb.jpg' },
];
const hierarchy = [{ name: 'Villa A', levels: [{ name: 'GF', locations: [{ id: 'loc1', name: 'Living room' }] }] }];

function renderViewer() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/projects/p1/viewer/loc1']}>
        <Routes>
          <Route path="/projects/:projectId/viewer/:locationId" element={<Viewer360 />} />
          <Route path="/projects/:projectId" element={<div>Project home</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Viewer360', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(projectsApi.getHierarchy).mockResolvedValue(hierarchy as never);
  });

  it('says when the location has no captures', async () => {
    vi.mocked(capturesApi.getViewerData).mockResolvedValue([]);
    renderViewer();
    expect(screen.getByText('Loading captures for this location…')).toBeInTheDocument();
    expect(await screen.findByText('No 360° captures registered at this location yet.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Untitled capture' })).toBeInTheDocument();
    expect(capturesApi.getViewerData).toHaveBeenCalledWith('p1', 'loc1');
  });

  it('shows the first capture with its location breadcrumb, detail preview and hotspots', async () => {
    vi.mocked(capturesApi.getViewerData).mockResolvedValue(captures as never);
    vi.mocked(capturesApi.getCapture).mockResolvedValue({ id: 'c1', previewUrl: 'https://x/c1-detail.jpg', hotspots: [{ id: 'h1', hotspotType: 'info' }] } as never);
    renderViewer();
    expect(await screen.findByText('Villa A · GF · Living room')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Week 1' })).toBeInTheDocument();
    expect(await screen.findByText('Panorama https://x/c1-detail.jpg')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hotspot h1' })).toBeInTheDocument();
    expect(document.title).toMatch(/360° Viewer: Week 1/);
  });

  it('switches capture from the picker, falling back to the thumbnail', async () => {
    vi.mocked(capturesApi.getViewerData).mockResolvedValue(captures as never);
    vi.mocked(capturesApi.getCapture).mockReturnValue(new Promise(() => {}));
    renderViewer();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('combobox', { name: 'Capture' }));
    await user.click(screen.getByRole('option', { name: 'Week 2' }));
    expect(screen.getByRole('heading', { name: 'Week 2' })).toBeInTheDocument();
    expect(screen.getByText('Panorama https://x/c2-thumb.jpg')).toBeInTheDocument();
  });

  it('follows a navigation hotspot to a capture at the same location', async () => {
    vi.mocked(capturesApi.getViewerData).mockResolvedValue(captures as never);
    vi.mocked(capturesApi.getCapture).mockImplementation(async (_p, id) => (id === 'c1'
      ? { id: 'c1', hotspots: [{ id: 'h-nav', hotspotType: 'navigation', targetCaptureId: 'c2' }] }
      : { id: 'c2', hotspots: [] }) as never);
    renderViewer();
    fireEvent.click(await screen.findByRole('button', { name: 'Hotspot h-nav' }));
    expect(await screen.findByRole('heading', { name: 'Week 2' })).toBeInTheDocument();
  });

  it('navigates to another location when the hotspot target lives elsewhere', async () => {
    vi.mocked(capturesApi.getViewerData).mockImplementation(async (_p, loc) => (loc === 'loc1' ? [captures[0]] : []) as never);
    vi.mocked(capturesApi.getCapture).mockImplementation(async (_p, id) => (id === 'c1'
      ? { id: 'c1', hotspots: [{ id: 'h-far', hotspotType: 'navigation', targetCaptureId: 'c9' }] }
      : { id: 'c9', locationId: 'loc2' }) as never);
    renderViewer();
    fireEvent.click(await screen.findByRole('button', { name: 'Hotspot h-far' }));
    await waitFor(() => expect(capturesApi.getViewerData).toHaveBeenCalledWith('p1', 'loc2'));
    // a single capture: no picker
    expect(screen.queryByRole('combobox', { name: 'Capture' })).toBeNull();
  });

  it('ignores non-navigation hotspots and goes back to the project', async () => {
    vi.mocked(capturesApi.getViewerData).mockResolvedValue([captures[0]] as never);
    vi.mocked(capturesApi.getCapture).mockResolvedValue({ id: 'c1', hotspots: [{ id: 'h-info', hotspotType: 'info' }] } as never);
    renderViewer();
    fireEvent.click(await screen.findByRole('button', { name: 'Hotspot h-info' }));
    expect(capturesApi.getCapture).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Back to project' }));
    expect(await screen.findByText('Project home')).toBeInTheDocument();
  });
});
