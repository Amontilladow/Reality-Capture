import { describe, it, expect, vi, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LiveScanModal } from './LiveScanModal';

const open = () => render(<LiveScanModal open pageCount={0} onClose={() => undefined} onCapture={() => undefined} />);

describe('LiveScanModal', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('holds the shutter until the camera shows a picture', () => {
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: () => new Promise(() => undefined) } });
    open();
    expect(screen.getByRole('button', { name: 'Take page' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Starting the camera');
    fireEvent.loadedMetadata(screen.getByLabelText('Camera view'));
    expect(screen.getByRole('button', { name: 'Take page' })).toBeEnabled();
  });

  it('sends one torch request for a double tap', async () => {
    const applyConstraints = vi.fn(() => new Promise<void>(() => undefined));
    const track = { getCapabilities: () => ({ torch: true }), applyConstraints, stop: () => undefined };
    const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => stream } });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    open();
    const light = await waitFor(() => screen.getByRole('button', { name: 'Light' }));
    fireEvent.click(light);
    fireEvent.click(light);
    expect(applyConstraints).toHaveBeenCalledTimes(1);
  });
});
