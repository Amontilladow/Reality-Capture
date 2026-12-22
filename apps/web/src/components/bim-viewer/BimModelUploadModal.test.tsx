import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BimModelUploadModal } from './BimModelUploadModal';

const api = vi.hoisted(() => ({ uploadBimModel: vi.fn() }));
vi.mock('../../lib/api/bim.api', () => api);

function renderIt(onClose = vi.fn()) {
  const qc = new QueryClient();
  const utils = render(<QueryClientProvider client={qc}><BimModelUploadModal open onClose={onClose} projectId="p1" /></QueryClientProvider>);
  const input = utils.baseElement.querySelector('input[type="file"]') as HTMLInputElement;
  return { onClose, input };
}

const ifc = (name: string) => new File(['ISO-10303-21'], name, { type: 'application/octet-stream' });

describe('BimModelUploadModal', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('starts empty with Upload disabled', () => {
    renderIt();
    expect(screen.getByText('Drag & drop an .ifc file, or click to browse')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upload' })).toBeDisabled();
  });

  it('queues dropped files with the .ifc extension removed, and can rename and remove them', async () => {
    const { input } = renderIt();
    await userEvent.upload(input, [ifc('Tower-A.IFC'), ifc('Podium.ifc')]);
    const names = await screen.findAllByRole('textbox');
    expect(names.map((n) => (n as HTMLInputElement).value)).toEqual(['Tower-A', 'Podium']);
    expect(screen.getAllByText('queued')).toHaveLength(2);
    await userEvent.clear(names[0]);
    await userEvent.type(names[0], 'Tower A Arch');
    expect(names[0]).toHaveValue('Tower A Arch');
    await userEvent.click(screen.getAllByRole('button', { name: 'Remove' })[1]);
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
  });

  it('uploads each file with its edited name, reports progress and errors, then offers Close', async () => {
    api.uploadBimModel
      .mockImplementationOnce(async (_p: string, _f: File, _n: string, onProgress: (n: number) => void) => { onProgress(40); return {}; })
      .mockRejectedValueOnce(new Error('Too large'));
    const { input, onClose } = renderIt();
    await userEvent.upload(input, [ifc('A.ifc'), ifc('B.ifc')]);
    await userEvent.click(screen.getByRole('button', { name: 'Upload' }));
    await waitFor(() => expect(screen.getByText('done')).toBeInTheDocument());
    expect(await screen.findByText('Too large')).toBeInTheDocument();
    expect(screen.getByText('error')).toBeInTheDocument();
    expect(api.uploadBimModel).toHaveBeenCalledTimes(2);
    expect(api.uploadBimModel.mock.calls[0].slice(0, 3)).toEqual(['p1', expect.any(File), 'A']);
    expect(api.uploadBimModel.mock.calls[1][2]).toBe('B');
    expect(screen.queryByRole('button', { name: 'Upload' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByText('Close', { selector: 'button' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('Cancel clears the queue and closes', async () => {
    const { input, onClose } = renderIt();
    await userEvent.upload(input, [ifc('A.ifc')]);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });
});
