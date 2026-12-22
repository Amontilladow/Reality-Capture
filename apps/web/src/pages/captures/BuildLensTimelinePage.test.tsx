import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, configure } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import BuildLensTimelinePage from './BuildLensTimelinePage';
import * as capturesApi from '../../lib/api/captures.api';
import * as projectsApi from '../../lib/api/projects.api';
import { confirmDialog } from '../../store/confirm.store';

configure({ asyncUtilTimeout: 8000 });

const h = vi.hoisted(() => ({
  stubAll: (real: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(real).map(([k, v]) => [k, typeof v === 'function' ? vi.fn() : v])),
}));
vi.mock('../../lib/api/captures.api', async (orig) => h.stubAll(await orig()));
vi.mock('../../lib/api/projects.api', async (orig) => h.stubAll(await orig()));
vi.mock('../../store/confirm.store', () => ({ confirmDialog: vi.fn() }));
vi.mock('../../components/captures/CaptureUploadModal', () => ({
  CaptureUploadModal: (p: { open: boolean; locations: { id: string }[]; defaultLocationId: string }) =>
    (p.open ? <div>upload modal for {p.defaultLocationId} with {p.locations.length} location</div> : null),
}));
vi.mock('../../components/viewer/ThreeJsViewer', () => ({
  ThreeJsViewer: (p: { imageUrl: string; initialYaw?: number; hotspots: { id: string }[]; onHotspotClick?: (h: unknown) => void }) => (
    <div>
      <span>viewer {p.imageUrl} yaw={p.initialYaw}</span>
      {p.hotspots.map((hs) => <button key={hs.id} onClick={() => p.onHotspotClick?.(hs)}>hotspot {hs.id}</button>)}
    </div>
  ),
}));

// The API returns captures newest first; the timeline shows them oldest first.
const caps = [
  { id: 'c3', captureType: 'photo', capturedAt: '2026-03-01T10:00:00Z', previewUrl: 'https://x/c3.jpg', title: 'Slab pour', locationId: 'L1' },
  { id: 'c2', captureType: 'photo_360', capturedAt: '2026-02-01T10:00:00Z', previewUrl: 'https://x/c2.jpg', compassHeadingDeg: 90, locationId: 'L1' },
  { id: 'c1', captureType: 'photo_360', capturedAt: '2026-01-01T10:00:00Z', previewUrl: 'https://x/c1.jpg', compassHeadingDeg: 0, locationId: 'L1' },
];

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/projects/p1/buildlens/L1']}>
        <Routes>
          <Route path="/projects/:projectId/buildlens/:locationId" element={<BuildLensTimelinePage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const dateBtn = (label: string) => screen.getByRole('button', { name: new RegExp(label) });

describe('BuildLensTimelinePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(capturesApi.getViewerData).mockResolvedValue(caps as never);
    vi.mocked(capturesApi.getCapture).mockImplementation(async (_p, id) => ({ ...caps.find((c) => c.id === id), hotspots: [] }) as never);
    vi.mocked(projectsApi.getHierarchy).mockResolvedValue([
      { id: 'b1', name: 'Villa 12', levels: [{ id: 'lv', name: 'Ground', locations: [{ id: 'L1', name: 'Kitchen' }] }] },
    ] as never);
  });
  afterEach(() => vi.useRealTimers());

  it('says so when no captures exist at the location', async () => {
    vi.mocked(capturesApi.getViewerData).mockResolvedValue([]);
    renderPage();
    expect(await screen.findByText('No captures registered at this location yet.')).toBeInTheDocument();
  });

  it('starts on the oldest capture, labels the location and orders the timeline oldest first', async () => {
    renderPage();
    expect(await screen.findByText('viewer https://x/c1.jpg yaw=0')).toBeInTheDocument();
    expect(await screen.findByText('Villa 12 · Ground · Kitchen')).toBeInTheDocument();
    const points = screen.getAllByTitle(/360° photo|Photo|Video/);
    expect(points.map((p) => p.textContent)).toEqual(['01 Jan 2026', '01 Feb 2026', '01 Mar 2026']);
  });

  it('keeps the same real-world bearing when switching between 360 photos', async () => {
    renderPage();
    await screen.findByText('viewer https://x/c1.jpg yaw=0');
    // c1 heading 0 -> c2 heading 90: lon' = 0 + (0 - 90) = -90
    fireEvent.click(dateBtn('01 Feb 2026'));
    expect(await screen.findByText('viewer https://x/c2.jpg yaw=-90')).toBeInTheDocument();
    // A flat photo is shown as an image, and its (absent) heading leaves the yaw unchanged.
    fireEvent.click(dateBtn('01 Mar 2026'));
    expect(await screen.findByRole('img', { name: 'Slab pour' })).toHaveAttribute('src', 'https://x/c3.jpg');
    fireEvent.click(dateBtn('01 Jan 2026'));
    expect(await screen.findByText('viewer https://x/c1.jpg yaw=-90')).toBeInTheDocument();
  });

  it('auto-advances while playing at the chosen speed and stops at the last capture', async () => {
    renderPage();
    await screen.findByText('viewer https://x/c1.jpg yaw=0');
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole('button', { name: '4×' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument();
    await act(async () => { vi.advanceTimersByTime(625); }); // 2500 / 4
    expect(screen.getByText('viewer https://x/c2.jpg yaw=-90')).toBeInTheDocument();
    await act(async () => { vi.advanceTimersByTime(625); });
    expect(screen.getByRole('img', { name: 'Slab pour' })).toBeInTheDocument();
    await act(async () => { vi.advanceTimersByTime(10); });
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument();
  });

  it('follows a navigation hotspot to a capture at another location', async () => {
    vi.mocked(capturesApi.getCapture).mockImplementation(async (_p, id) => {
      if (id === 'far') return { id: 'far', locationId: 'L9' } as never;
      return { ...caps.find((c) => c.id === id), hotspots: [{ id: 'h1', hotspotType: 'navigation', targetCaptureId: 'far' }] } as never;
    });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/projects/p1/buildlens/L1']}>
          <Routes>
            <Route path="/projects/:projectId/buildlens/:locationId" element={<BuildLensTimelinePage />} />
            <Route path="/projects/:projectId/buildlens/L9" element={<div>location L9 page</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'hotspot h1' }));
    expect(await screen.findByText('location L9 page')).toBeInTheDocument();
  });

  it('edits the capture date and sends it as ISO', async () => {
    vi.mocked(capturesApi.updateCapture).mockResolvedValue({} as never);
    renderPage();
    await screen.findByText('viewer https://x/c1.jpg yaw=0');
    fireEvent.click(screen.getByTitle('Edit capture date'));
    const input = document.querySelector('input[type="datetime-local"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '2026-01-05T08:30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(capturesApi.updateCapture).toHaveBeenCalledWith('p1', 'c1', { capturedAt: new Date('2026-01-05T08:30').toISOString() }));
  });

  it('deletes the active capture only after confirmation', async () => {
    vi.mocked(confirmDialog).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    vi.mocked(capturesApi.deleteCapture).mockResolvedValue({} as never);
    renderPage();
    await screen.findByText('viewer https://x/c1.jpg yaw=0');
    fireEvent.click(screen.getByTitle('Delete this capture'));
    await waitFor(() => expect(confirmDialog).toHaveBeenCalledTimes(1));
    expect(capturesApi.deleteCapture).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTitle('Delete this capture'));
    await waitFor(() => expect(capturesApi.deleteCapture).toHaveBeenCalledWith('p1', 'c1'));
  });

  it('compares the earliest and latest captures side by side', async () => {
    renderPage();
    await screen.findByText('viewer https://x/c1.jpg yaw=0');
    fireEvent.click(screen.getByRole('button', { name: 'More timeline actions' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Compare two captures' }));
    expect(screen.getByRole('slider', { name: 'Before capture date' })).toHaveValue('0');
    expect(screen.getByRole('slider', { name: 'After capture date' })).toHaveValue('2');
    fireEvent.change(screen.getByRole('slider', { name: 'Before capture date' }), { target: { value: '1' } });
    expect(screen.getByText(/^viewer https:\/\/x\/c2.jpg yaw=$/)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Slab pour' })).toBeInTheDocument();
  });

  it('bulk-deletes selected captures', async () => {
    vi.mocked(confirmDialog).mockResolvedValue(true);
    vi.mocked(capturesApi.bulkDeleteCaptures).mockResolvedValue({} as never);
    renderPage();
    await screen.findByText('viewer https://x/c1.jpg yaw=0');
    fireEvent.click(screen.getByRole('button', { name: 'More timeline actions' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Select captures' }));
    fireEvent.click(dateBtn('01 Jan 2026'));
    fireEvent.click(dateBtn('01 Mar 2026'));
    expect(screen.getByText('2 selected')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Delete selected/ }));
    await waitFor(() => expect(capturesApi.bulkDeleteCaptures).toHaveBeenCalledWith('p1', ['c1', 'c3']));
    expect(vi.mocked(confirmDialog).mock.calls[0][0]).toBe('Delete 2 capture(s) and all their renditions? This cannot be undone.');
  });

  it('opens the upload modal for this location', async () => {
    renderPage();
    await screen.findByText('Villa 12 · Ground · Kitchen');
    fireEvent.click(screen.getByRole('button', { name: /Upload capture/ }));
    expect(screen.getByText('upload modal for L1 with 1 location')).toBeInTheDocument();
  });
});
