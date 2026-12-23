import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import { SnagItemFormModal } from './SnagItemFormModal';
import { createSnagItem, updateSnagItem, type SnagListItem } from '../../lib/api/snagging.api';
import type { ProjectMember } from '../../lib/api/projects.api';

vi.mock('../../lib/api/snagging.api', () => ({ createSnagItem: vi.fn(), updateSnagItem: vi.fn() }));
vi.mock('../hierarchy/BuildingLevelRoomPicker', () => ({
  BuildingLevelRoomPicker: ({ onChange }: { onChange: (v: { buildingId: string; levelId: string; locationId: string }) => void }) => (
    <button type="button" onClick={() => onChange({ buildingId: 'b1', levelId: 'l1', locationId: '' })}>Pick Villa A ground</button>
  ),
}));

const members = [
  { userId: 'u1', firstName: 'Ali', lastName: 'Hamad', email: 'ali@x.com' },
  { userId: 'u2', firstName: '', lastName: '', email: 'aws@x.com' },
] as ProjectMember[];

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(createSnagItem).mockResolvedValue({ id: 's1' } as never);
  vi.mocked(updateSnagItem).mockResolvedValue({ id: 's1' } as never);
});

function renderModal(props: Partial<Parameters<typeof SnagItemFormModal>[0]> = {}) {
  const onClose = vi.fn();
  renderWithProviders(<SnagItemFormModal open onClose={onClose} projectId="p1" members={members} hierarchy={[]} {...props} />);
  return { onClose };
}

describe('SnagItemFormModal', () => {
  it('requires a title before calling the API', async () => {
    const user = userEvent.setup();
    const { onClose } = renderModal();
    expect(screen.getByText('New snag item')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create snag item' }));
    expect(await screen.findByText('Title is required.')).toBeInTheDocument();
    expect(createSnagItem).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('creates a snag with the entered fields and closes', async () => {
    const user = userEvent.setup();
    const { onClose } = renderModal();
    await user.type(screen.getByLabelText('Title *'), '  Paint touch-up  ');
    await user.type(screen.getByLabelText('Trade'), 'Painting');
    await user.click(screen.getByRole('button', { name: 'Pick Villa A ground' }));
    await user.click(screen.getByRole('combobox', { name: 'Priority' }));
    await user.click(await screen.findByRole('option', { name: 'High' }));
    await user.click(screen.getByRole('combobox', { name: 'Assigned to' }));
    await user.click(await screen.findByRole('option', { name: 'aws@x.com' }));
    await user.click(screen.getByRole('button', { name: 'Create snag item' }));
    await waitFor(() => expect(createSnagItem).toHaveBeenCalledWith('p1', {
      title: 'Paint touch-up', description: undefined, location: undefined,
      buildingId: 'b1', levelId: 'l1', locationId: undefined,
      trade: 'Painting', priority: 'high', assignedTo: 'u2', dueDate: undefined,
    }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('prefills from an AI draft', () => {
    renderModal({ draftValues: { title: 'Cracked skirting', trade: 'Joinery', dueDate: '2027-01-15T00:00:00Z' } });
    expect(screen.getByLabelText('Title *')).toHaveValue('Cracked skirting');
    expect(screen.getByLabelText('Trade')).toHaveValue('Joinery');
    expect(screen.getByLabelText('Due date')).toHaveValue('2027-01-15');
  });

  it('edits an existing snag and shows API errors', async () => {
    vi.mocked(updateSnagItem).mockRejectedValueOnce(new Error('You cannot edit a verified snag'));
    const snag = { id: 's9', title: 'Loose socket', priority: 'low', assignedTo: 'u1', location: 'Kitchen', dueDate: '2027-02-01T00:00:00Z' } as unknown as SnagListItem;
    const user = userEvent.setup();
    const { onClose } = renderModal({ snag });
    expect(screen.getByText('Edit snag item')).toBeInTheDocument();
    expect(screen.getByLabelText('Location')).toHaveValue('Kitchen');
    expect(screen.getByRole('combobox', { name: 'Assigned to' })).toHaveTextContent('Ali Hamad');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('You cannot edit a verified snag')).toBeInTheDocument();
    expect(updateSnagItem).toHaveBeenCalledWith('p1', 's9', expect.objectContaining({ title: 'Loose socket', priority: 'low', assignedTo: 'u1', location: 'Kitchen', dueDate: '2027-02-01T00:00:00.000Z' }));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('cancel closes without saving', async () => {
    const user = userEvent.setup();
    const { onClose } = renderModal();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalled();
    expect(createSnagItem).not.toHaveBeenCalled();
  });
});
