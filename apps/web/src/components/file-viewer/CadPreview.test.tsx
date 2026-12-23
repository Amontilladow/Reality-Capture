import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import CadPreview from './CadPreview';

const dxf = vi.hoisted(() => ({
  hasRenderer: true,
  loadError: null as Error | null,
  instances: [] as Array<Record<string, ReturnType<typeof vi.fn>>>,
}));
vi.mock('dxf-viewer', () => ({
  DxfViewer: class {
    calls = {
      SetClearColor: vi.fn(), Render: vi.fn(), ShowLayer: vi.fn(), FitView: vi.fn(), Destroy: vi.fn(),
    };
    constructor() { dxf.instances.push(this.calls); }
    HasRenderer() { return dxf.hasRenderer; }
    SetClearColor(c: string) { this.calls.SetClearColor(c); }
    Render() { this.calls.Render(); }
    ShowLayer(n: string, v: boolean) { this.calls.ShowLayer(n, v); }
    FitView(...a: number[]) { this.calls.FitView(...a); }
    Destroy() { this.calls.Destroy(); }
    GetBounds() { return { minX: 10, maxX: 110, minY: 20, maxY: 70 }; }
    GetOrigin() { return { x: 10, y: 20 }; }
    GetLayers() { return [{ name: 'A-WALL', displayName: 'A-WALL', color: 0xff0000, visible: true }, { name: 'M-DUCT', displayName: 'M-DUCT', color: 0x00ff, visible: true }]; }
    async Load({ progressCbk }: { progressCbk: (p: string) => void }) {
      progressCbk('parse');
      if (dxf.loadError) throw dxf.loadError;
    }
  },
}));

class FakeWorker {
  static reply: { ok: boolean; dxf?: ArrayBuffer; error?: string } = { ok: true, dxf: new ArrayBuffer(2) };
  static posted: unknown[] = [];
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  terminate = vi.fn();
  postMessage(data: unknown) {
    FakeWorker.posted.push(data);
    setTimeout(() => this.onmessage?.({ data: FakeWorker.reply }), 0);
  }
}

beforeEach(() => {
  dxf.hasRenderer = true;
  dxf.loadError = null;
  dxf.instances = [];
  FakeWorker.posted = [];
  FakeWorker.reply = { ok: true, dxf: new ArrayBuffer(2) };
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:dxf'), revokeObjectURL: vi.fn() }));
});
afterEach(() => vi.unstubAllGlobals());

describe('CadPreview', () => {
  it('loads a DXF, then fits, recolours and toggles layers', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<CadPreview bytes={new ArrayBuffer(4)} />);
    expect(screen.getByText('Reading drawing…')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Fit' }));
    const v = dxf.instances[0];
    expect(v.FitView).toHaveBeenCalledWith(0, 100, 0, 50);
    expect(v.SetClearColor).toHaveBeenCalledWith('#0b0f14');
    await user.click(screen.getByRole('button', { name: 'White background' }));
    expect(v.SetClearColor).toHaveBeenLastCalledWith('#ffffff');
    await user.click(screen.getByRole('button', { name: 'Layers (2)' }));
    await user.click(screen.getByLabelText('M-DUCT'));
    expect(v.ShowLayer).toHaveBeenCalledWith('M-DUCT', false);
    expect(screen.getByLabelText('M-DUCT')).not.toBeChecked();
    unmount();
    expect(v.Destroy).toHaveBeenCalled();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:dxf');
  });

  it('converts a DWG in a worker before loading it', async () => {
    const bytes = new ArrayBuffer(8);
    render(<CadPreview bytes={bytes} format="dwg" />);
    expect(screen.getByText('Converting DWG…')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Fit' })).toBeInTheDocument();
    expect(FakeWorker.posted).toHaveLength(1);
    expect(FakeWorker.posted[0]).not.toBe(bytes);
  });

  it('explains a DWG that cannot be converted', async () => {
    FakeWorker.reply = { ok: false, error: 'unsupported version' };
    render(<CadPreview bytes={new ArrayBuffer(8)} format="dwg" />);
    expect(await screen.findByText('This DWG could not be converted for preview (unsupported version). Download it to open in AutoCAD.')).toBeInTheDocument();
  });

  it('explains when WebGL or parsing fails', async () => {
    dxf.hasRenderer = false;
    const first = render(<CadPreview bytes={new ArrayBuffer(4)} />);
    expect(await screen.findByText('WebGL is not available in this browser, so the drawing cannot be shown.')).toBeInTheDocument();
    first.unmount();
    dxf.hasRenderer = true;
    dxf.loadError = new Error('');
    render(<CadPreview bytes={new ArrayBuffer(4)} />);
    await waitFor(() => expect(screen.getByText('This drawing could not be displayed.')).toBeInTheDocument());
    expect(screen.getByText('Download the file to open it in your CAD software.')).toBeInTheDocument();
  });
});
