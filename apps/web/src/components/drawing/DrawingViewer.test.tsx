import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, act } from '@testing-library/react';
import { DrawingViewer } from './DrawingViewer';
import type { Pin } from '../../lib/api/drawings.api';

const pdf = vi.hoisted(() => ({
  numPages: 3,
  loadError: null as Error | null,
  renderError: null as Error | null,
  getDocument: vi.fn(),
  getPage: vi.fn(),
  destroy: vi.fn(),
}));
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: 'pdf.worker.js' }));
vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: {},
  getDocument: (url: string) => {
    pdf.getDocument(url);
    return {
      promise: pdf.loadError ? Promise.reject(pdf.loadError) : Promise.resolve({
        numPages: pdf.numPages,
        destroy: pdf.destroy,
        getPage: async (n: number) => {
          pdf.getPage(n);
          return {
            getViewport: ({ scale }: { scale: number }) => ({ width: 1000 * scale, height: 500 * scale }),
            render: () => ({ promise: pdf.renderError ? Promise.reject(pdf.renderError) : Promise.resolve(), cancel: vi.fn() }),
          };
        },
      }),
    };
  },
}));

const pin = (over: Partial<Pin>): Pin => ({
  locationId: 'p1', name: 'Pin', posXNorm: 0.5, posYNorm: 0.5, pageNumber: 1, createdVia: 'floor_plan_tap', createdAt: '', captureCount: 0, linkedRecord: null, ...over,
}) as Pin;

beforeEach(() => {
  Object.assign(pdf, { numPages: 3, loadError: null, renderError: null });
  pdf.getDocument.mockClear(); pdf.getPage.mockClear(); pdf.destroy.mockClear();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ clearRect: vi.fn(), drawImage: vi.fn() } as never);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function surface() {
  return screen.getByRole('img', { name: 'Floor plan drawing' }).parentElement as HTMLDivElement;
}

describe('DrawingViewer', () => {
  it('loads a PDF once, reports its page count and renders the requested page to the container width', async () => {
    const onNumPages = vi.fn();
    const { rerender } = render(<DrawingViewer fileUrl="https://s3/plan.pdf?sig=1" isPdf page={2} pins={[]} onNumPages={onNumPages} />);
    await waitFor(() => expect(surface()).toHaveStyle({ width: '900px', height: '450px' }));
    expect(onNumPages).toHaveBeenCalledWith(3);
    expect(pdf.getPage).toHaveBeenLastCalledWith(2);
    rerender(<DrawingViewer fileUrl="https://s3/plan.pdf?sig=2" isPdf page={9} pins={[]} onNumPages={onNumPages} />);
    await waitFor(() => expect(pdf.getPage).toHaveBeenLastCalledWith(3));
    expect(pdf.getDocument).toHaveBeenCalledTimes(1);
  });

  it('places a pin at the clicked fraction of the drawing only in placing mode', async () => {
    const onPlacePin = vi.fn();
    const { rerender } = render(<DrawingViewer fileUrl="https://s3/plan.pdf" isPdf pins={[]} onPlacePin={onPlacePin} />);
    await waitFor(() => expect(surface()).toHaveStyle({ width: '900px' }));
    vi.spyOn(screen.getByRole('img', { name: 'Floor plan drawing' }), 'getBoundingClientRect').mockReturnValue({ left: 100, top: 50, width: 900, height: 450 } as DOMRect);
    fireEvent.click(surface(), { clientX: 325, clientY: 140 });
    expect(onPlacePin).not.toHaveBeenCalled();
    rerender(<DrawingViewer fileUrl="https://s3/plan.pdf" isPdf pins={[]} onPlacePin={onPlacePin} placingMode />);
    fireEvent.click(surface(), { clientX: 325, clientY: 140 });
    expect(onPlacePin).toHaveBeenCalledWith(0.25, 0.2);
  });

  it('draws pins and reports pin clicks without placing a new one', async () => {
    const onPinClick = vi.fn();
    const onPlacePin = vi.fn();
    const pins = [pin({ locationId: 'a', captureCount: 2, compassHeadingDeg: 90 }), pin({ locationId: 'b', purpose: 'camera_location' } as Partial<Pin>)];
    const { container } = render(<DrawingViewer fileUrl="https://s3/plan.pdf" isPdf pins={pins} placingMode onPlacePin={onPlacePin} onPinClick={onPinClick} />);
    await waitFor(() => expect(container.querySelectorAll('svg > g')).toHaveLength(2));
    const [first, second] = container.querySelectorAll('svg > g');
    expect(first).toHaveAttribute('transform', 'translate(450, 225)');
    expect(first.querySelector('line')).not.toBeNull();
    expect(second.querySelectorAll('rect')).toHaveLength(2);
    fireEvent.click(first);
    expect(onPinClick).toHaveBeenCalledWith(pins[0]);
    expect(onPlacePin).not.toHaveBeenCalled();
  });

  it('shows load and render errors', async () => {
    pdf.loadError = new Error('404');
    const first = render(<DrawingViewer fileUrl="https://s3/missing.pdf" isPdf pins={[]} />);
    expect(await screen.findByText('Could not load this drawing.')).toBeInTheDocument();
    first.unmount();
    pdf.loadError = null;
    pdf.renderError = new Error('bad operator');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<DrawingViewer fileUrl="https://s3/other.pdf" isPdf pins={[]} />);
    expect(await screen.findByText('Could not render this drawing.')).toBeInTheDocument();
  });

  it('ignores a cancelled render', async () => {
    const cancelled = Object.assign(new Error('cancelled'), { name: 'RenderingCancelledException' });
    pdf.renderError = cancelled;
    render(<DrawingViewer fileUrl="https://s3/plan.pdf" isPdf pins={[]} />);
    await waitFor(() => expect(pdf.getPage).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText('Could not render this drawing.')).not.toBeInTheDocument();
  });

  it('draws a raster image scaled to the container', async () => {
    class FakeImage {
      width = 1800; height = 1200; onload: (() => void) | null = null; onerror: (() => void) | null = null;
      set src(_v: string) { setTimeout(() => this.onload?.(), 0); }
    }
    vi.stubGlobal('Image', FakeImage);
    render(<DrawingViewer fileUrl="https://s3/plan.png" isPdf={false} pins={[]} />);
    await waitFor(() => expect(surface()).toHaveStyle({ width: '900px', height: '600px' }));
    expect(pdf.getDocument).not.toHaveBeenCalled();
  });

  it('reports an image that fails to load', async () => {
    class BrokenImage {
      onload: (() => void) | null = null; onerror: (() => void) | null = null;
      set src(_v: string) { setTimeout(() => this.onerror?.(), 0); }
    }
    vi.stubGlobal('Image', BrokenImage);
    render(<DrawingViewer fileUrl="https://s3/plan.png" isPdf={false} pins={[]} />);
    expect(await screen.findByText('Could not load drawing image.')).toBeInTheDocument();
  });

  // RC-11: during a zoom redraw the wrapper still has the old size, so a click then would be stored wrongly.
  it('ignores clicks while the drawing is being redrawn at a new zoom, and measures correctly afterwards', () => {
    const images: { onload?: () => void; width: number; height: number; src?: string }[] = [];
    vi.stubGlobal('Image', class { width = 1000; height = 500; onload?: () => void; constructor() { images.push(this); } });
    const onPlacePin = vi.fn();
    const view = (zoom: number) => <DrawingViewer fileUrl="https://s3/plan.png" isPdf={false} pins={[]} zoom={zoom} placingMode onPlacePin={onPlacePin} />;
    const { rerender } = render(view(1));
    const rect = vi.spyOn(screen.getByRole('img', { name: 'Floor plan drawing' }), 'getBoundingClientRect');
    rect.mockReturnValue({ left: 0, top: 0, width: 900, height: 450 } as DOMRect);
    fireEvent.click(surface(), { clientX: 180, clientY: 90 });
    expect(onPlacePin).not.toHaveBeenCalled(); // not drawn yet
    act(() => images[0].onload!());
    fireEvent.click(surface(), { clientX: 180, clientY: 90 });
    expect(onPlacePin).toHaveBeenLastCalledWith(0.2, 0.2);

    rerender(view(2)); // the new image has not arrived
    onPlacePin.mockClear();
    fireEvent.click(surface(), { clientX: 180, clientY: 90 });
    expect(onPlacePin).not.toHaveBeenCalled();

    act(() => images[1].onload!());
    rect.mockReturnValue({ left: 0, top: 0, width: 1800, height: 900 } as DOMRect);
    fireEvent.click(surface(), { clientX: 360, clientY: 180 });
    expect(onPlacePin).toHaveBeenLastCalledWith(0.2, 0.2);
  });

  it('ignores clicks after a page change until that page is on screen', async () => {
    const onPlacePin = vi.fn();
    const view = (page: number) => <DrawingViewer fileUrl="https://s3/plan.pdf" isPdf page={page} pins={[]} placingMode onPlacePin={onPlacePin} />;
    const { rerender } = render(view(1));
    await waitFor(() => expect(surface()).toHaveStyle({ width: '900px' }));
    vi.spyOn(screen.getByRole('img', { name: 'Floor plan drawing' }), 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 900, height: 450 } as DOMRect);
    rerender(view(2));
    fireEvent.click(surface(), { clientX: 90, clientY: 90 });
    expect(onPlacePin).not.toHaveBeenCalled();
    await waitFor(() => { fireEvent.click(surface(), { clientX: 90, clientY: 90 }); expect(onPlacePin).toHaveBeenCalledWith(0.1, 0.2); });
  });
});
