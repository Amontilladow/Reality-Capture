import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const api = vi.hoisted(() => ({ uploadDrawing: vi.fn() }));
vi.mock('../../lib/api/drawings.api', () => api);
vi.mock('../hierarchy/BuildingLevelRoomPicker', () => ({
  BuildingLevelRoomPicker: ({ onChange }: { onChange: (v: unknown) => void }) => (
    <button type="button" onClick={() => onChange({ buildingId: 'b1', levelId: 'l1', locationId: '' })}>Pick level</button>
  ),
}));
import { DrawingUploadModal } from './DrawingUploadModal';

function renderIt(onClose = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const utils = render(<QueryClientProvider client={qc}><DrawingUploadModal open onClose={onClose} projectId="p1" hierarchy={[]} /></QueryClientProvider>);
  const input = utils.baseElement.querySelector('input[type="file"]') as HTMLInputElement;
  return { onClose, input };
}

const pdf = (name: string) => new File(['%PDF'], name, { type: 'application/pdf' });

describe('DrawingUploadModal', () => {
  beforeEach(() => { vi.clearAllMocks(); api.uploadDrawing.mockResolvedValue({}); });

  it('needs a file before Upload is enabled', () => {
    renderIt();
    expect(screen.getByText('Drag a PDF here, or click to browse')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upload' })).toBeDisabled();
  });

  it('takes the title from the PDF name and uploads with the chosen place and optional fields', async () => {
    const { input, onClose } = renderIt();
    const file = pdf('Level-1-Plan.PDF');
    await userEvent.upload(input, file);
    expect(await screen.findByText('Level-1-Plan.PDF')).toBeInTheDocument();
    expect(screen.getByLabelText('Title')).toHaveValue('Level-1-Plan');
    await userEvent.click(screen.getByRole('button', { name: 'Pick level' }));
    await userEvent.type(screen.getByLabelText('Drawing number'), 'A-101');
    await userEvent.click(screen.getByRole('button', { name: 'Upload' }));
    await waitFor(() => expect(api.uploadDrawing).toHaveBeenCalled());
    expect(api.uploadDrawing).toHaveBeenCalledWith('p1', file, {
      title: 'Level-1-Plan', levelId: 'l1', locationId: undefined, drawingType: undefined, drawingNumber: 'A-101', revision: undefined,
    });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('disables Upload when the title is cleared', async () => {
    const { input } = renderIt();
    await userEvent.upload(input, pdf('x.pdf'));
    await userEvent.clear(screen.getByLabelText('Title'));
    expect(screen.getByRole('button', { name: 'Upload' })).toBeDisabled();
  });

  it('shows the error from a failed upload and stays open', async () => {
    api.uploadDrawing.mockRejectedValue(new Error('Not a single sheet'));
    const { input, onClose } = renderIt();
    await userEvent.upload(input, pdf('x.pdf'));
    await userEvent.click(screen.getByRole('button', { name: 'Upload' }));
    expect(await screen.findByText('Not a single sheet')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});
