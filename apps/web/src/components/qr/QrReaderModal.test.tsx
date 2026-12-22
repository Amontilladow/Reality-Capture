import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const m = vi.hoisted(() => ({ readQr: vi.fn(), readQrFromFile: vi.fn(), showToast: vi.fn() }));
vi.mock('../../lib/qr-reader', async (orig) => ({ ...(await orig<typeof import('../../lib/qr-reader')>()), readQr: m.readQr, readQrFromFile: m.readQrFromFile }));
vi.mock('../../store/toast.store', () => ({ showToast: m.showToast }));
import { QrReaderModal } from './QrReaderModal';

function Where() { const l = useLocation(); return <div data-testid="where">{l.pathname}</div>; }

function renderIt() {
  const onClose = vi.fn();
  render(
    <MemoryRouter initialEntries={['/']}>
      <QrReaderModal open onClose={onClose} />
      <Routes><Route path="*" element={<Where />} /></Routes>
    </MemoryRouter>,
  );
  return onClose;
}

const photo = () => new File(['img'], 'code.png', { type: 'image/png' });
const pick = () => userEvent.upload(screen.getByLabelText('Choose a photo of a QR code'), photo());

describe('QrReaderModal', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('explains when the browser has no camera access', async () => {
    renderIt();
    expect(await screen.findByRole('alert')).toHaveTextContent('This browser cannot open the camera here. Use "Choose a photo" instead.');
    expect(screen.queryByLabelText('Camera view')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Choose a photo' })).toBeInTheDocument();
  });

  it('opens an M4OS share link straight away', async () => {
    const code = 'a'.repeat(32);
    m.readQrFromFile.mockResolvedValue(`${window.location.origin}/q/${code}`);
    const onClose = renderIt();
    await pick();
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(`/q/${code}`));
    expect(onClose).toHaveBeenCalled();
  });

  it('shows an outside link first and opens it only on tap', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    m.readQrFromFile.mockResolvedValue('https://evil.example/login');
    renderIt();
    await pick();
    expect(await screen.findByText('This code points outside M4OS. Check the address before you open it.')).toBeInTheDocument();
    expect(screen.getByText('https://evil.example/login')).toBeInTheDocument();
    expect(open).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Open link' }));
    expect(open).toHaveBeenCalledWith('https://evil.example/login', '_blank', 'noopener,noreferrer');
    await userEvent.click(screen.getByRole('button', { name: 'Scan again' }));
    expect(screen.getByRole('button', { name: 'Choose a photo' })).toBeInTheDocument();
    open.mockRestore();
  });

  it('shows plain text and copies it', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    m.readQrFromFile.mockResolvedValue('  PUMP-07 serial 1234 ');
    renderIt();
    await pick();
    expect(await screen.findByText('PUMP-07 serial 1234')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(writeText).toHaveBeenCalledWith('PUMP-07 serial 1234');
    await waitFor(() => expect(m.showToast).toHaveBeenCalledWith('Copied', 'success'));
  });

  it('toasts when a photo has no code or cannot be read', async () => {
    m.readQrFromFile.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('bad'));
    renderIt();
    await pick();
    await waitFor(() => expect(m.showToast).toHaveBeenCalledWith('No QR code found in that photo.', 'danger'));
    await pick();
    await waitFor(() => expect(m.showToast).toHaveBeenCalledWith('Could not read that photo.', 'danger'));
  });
});
