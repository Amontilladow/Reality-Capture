import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import { QaqcFormModal } from './QaqcFormModal';
import { createQaqcRecord, linkQaqcCapture, uploadQaqcAttachment } from '../../lib/api/qaqc-records.api';
import { uploadCapture } from '../../lib/api/captures.api';
import type { ProjectMember } from '../../lib/api/projects.api';

vi.mock('../../lib/api/qaqc-records.api', () => ({ createQaqcRecord: vi.fn(), uploadQaqcAttachment: vi.fn(), linkQaqcCapture: vi.fn() }));
vi.mock('../../lib/api/captures.api', () => ({ uploadCapture: vi.fn() }));
vi.mock('../ui/TakePhotoButton', () => ({ TakePhotoButton: () => null }));

const members = [{ userId: 'u1', firstName: 'Ali', lastName: 'Hamad', email: 'ali@x.com' }] as ProjectMember[];

async function pick(user: ReturnType<typeof userEvent.setup>, combo: string, option: string) {
  await user.click(screen.getByRole('combobox', { name: combo }));
  await user.click(await screen.findByRole('option', { name: option }));
}

function fileInputs() {
  return document.querySelectorAll<HTMLInputElement>('input[type="file"]');
}

function renderModal(recordType: 'ncr' | 'sor' | 'wir' | 'mir' = 'ncr') {
  const onClose = vi.fn();
  renderWithProviders(<QaqcFormModal open onClose={onClose} projectId="p1" recordType={recordType} members={members} />);
  return { onClose };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:preview'), revokeObjectURL: vi.fn() }));
  vi.mocked(createQaqcRecord).mockResolvedValue({ id: 'rec-1' } as never);
  vi.mocked(uploadCapture).mockResolvedValue({ id: 'cap-1' } as never);
  vi.mocked(linkQaqcCapture).mockResolvedValue({} as never);
  vi.mocked(uploadQaqcAttachment).mockResolvedValue({} as never);
});
afterEach(() => vi.unstubAllGlobals());

describe('QaqcFormModal', () => {
  it('titles the form by record type', () => {
    renderModal('mir');
    expect(screen.getByText('New MIR')).toBeInTheDocument();
    expect(screen.getByText('Material Inspection Request')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create MIR' })).toBeInTheDocument();
  });

  it('validates subject, description, discipline and the "other" discipline in turn', async () => {
    const user = userEvent.setup();
    renderModal();
    const create = screen.getByRole('button', { name: 'Create NCR' });
    await user.click(create);
    expect(await screen.findByText('Subject is required.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Subject *'), 'Honeycombing');
    await user.click(create);
    expect(await screen.findByText('Description is required.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Description *'), 'At column C4');
    await user.click(create);
    expect(await screen.findByText('Discipline is required.')).toBeInTheDocument();
    await pick(user, 'Discipline *', 'Other');
    await user.click(create);
    expect(await screen.findByText('Please specify the discipline.')).toBeInTheDocument();
    expect(createQaqcRecord).not.toHaveBeenCalled();
  });

  it('creates the record, then uploads photos as captures and documents as attachments', async () => {
    const user = userEvent.setup();
    const { onClose } = renderModal();
    await user.type(screen.getByLabelText('Subject *'), ' Honeycombing ');
    await user.type(screen.getByLabelText('Description *'), 'At column C4');
    await pick(user, 'Discipline *', 'Mechanical');
    await pick(user, 'Priority', 'High');
    await pick(user, 'Assignee', 'Ali Hamad');
    const [photoInput, docInput] = fileInputs();
    const photo = new File(['p'], 'c4.jpg', { type: 'image/jpeg' });
    await user.upload(photoInput, photo);
    expect(screen.getByText('Photos (1)')).toBeInTheDocument();
    await pick(user, 'Document type', 'Method Statement');
    const doc = new File(['d'], 'ms.pdf', { type: 'application/pdf' });
    await user.upload(docInput, doc);
    expect(screen.getByText('(Method Statement)')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Create NCR' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(createQaqcRecord).toHaveBeenCalledWith('p1', {
      recordType: 'ncr', subject: 'Honeycombing', description: 'At column C4', priority: 'high',
      discipline: 'mechanical', disciplineOther: undefined, assignedTo: 'u1', dueDate: undefined,
    });
    expect(uploadCapture).toHaveBeenCalledWith('p1', photo, { captureType: 'photo_standard', title: 'Evidence: Honeycombing', origin: 'qaqc_evidence' });
    expect(linkQaqcCapture).toHaveBeenCalledWith('p1', 'rec-1', 'cap-1', 'issue');
    expect(uploadQaqcAttachment).toHaveBeenCalledWith('p1', 'rec-1', doc, { kind: 'issue', documentType: 'method_statement' });
  });

  it('removes a picked photo before saving', async () => {
    const user = userEvent.setup();
    renderModal();
    await user.upload(fileInputs()[0], new File(['p'], 'c4.jpg', { type: 'image/jpeg' }));
    await user.click(screen.getByRole('button', { name: 'Remove c4.jpg' }));
    expect(screen.queryByAltText('c4.jpg')).not.toBeInTheDocument();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview');
  });

  it('shows a server error and keeps the form open', async () => {
    vi.mocked(createQaqcRecord).mockRejectedValueOnce(new Error('Assignee is not on this project'));
    const user = userEvent.setup();
    const { onClose } = renderModal();
    await user.type(screen.getByLabelText('Subject *'), 'S');
    await user.type(screen.getByLabelText('Description *'), 'D');
    await pick(user, 'Discipline *', 'Other');
    await user.type(screen.getByLabelText('Please specify *'), 'Facade');
    await user.click(screen.getByRole('button', { name: 'Create NCR' }));
    expect(await screen.findByText('Assignee is not on this project')).toBeInTheDocument();
    expect(createQaqcRecord).toHaveBeenCalledWith('p1', expect.objectContaining({ discipline: 'other', disciplineOther: 'Facade' }));
    expect(onClose).not.toHaveBeenCalled();
  });
});
