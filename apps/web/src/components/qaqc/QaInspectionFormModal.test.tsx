import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import { QaInspectionFormModal } from './QaInspectionFormModal';
import { createInspection } from '../../lib/api/qa-inspections.api';
import type { ProjectMember } from '../../lib/api/projects.api';

vi.mock('../../lib/api/qa-inspections.api', () => ({ createInspection: vi.fn() }));

const members = [{ userId: 'u1', firstName: 'Rahul', lastName: 'K', email: 'r@x.com' }] as ProjectMember[];

function renderModal() {
  const onClose = vi.fn();
  renderWithProviders(<QaInspectionFormModal open onClose={onClose} projectId="p1" members={members} />);
  return { onClose };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(createInspection).mockResolvedValue({ id: 'i1' } as never);
});

describe('QaInspectionFormModal', () => {
  it('validates title then checklist', async () => {
    const user = userEvent.setup();
    renderModal();
    await user.click(screen.getByRole('button', { name: 'Create inspection' }));
    expect(await screen.findByText('Title is required.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Title *'), 'Level 3 pour');
    await user.click(screen.getByRole('button', { name: 'Create inspection' }));
    expect(await screen.findByText('List what this inspection covers.')).toBeInTheDocument();
    expect(createInspection).not.toHaveBeenCalled();
  });

  it('creates the inspection with inspector and date', async () => {
    const user = userEvent.setup();
    const { onClose } = renderModal();
    await user.type(screen.getByLabelText('Title *'), 'Level 3 pour');
    await user.type(screen.getByLabelText("What's being checked *"), 'Rebar spacing');
    await user.type(screen.getByLabelText('Type'), 'Structural');
    await user.click(screen.getByRole('combobox', { name: 'Inspector' }));
    await user.click(await screen.findByRole('option', { name: 'Rahul K' }));
    await user.type(screen.getByLabelText('Inspection date'), '2027-01-10');
    await user.click(screen.getByRole('button', { name: 'Create inspection' }));
    await waitFor(() => expect(createInspection).toHaveBeenCalledWith('p1', {
      title: 'Level 3 pour', inspectionType: 'Structural', location: undefined, checklist: 'Rebar spacing',
      assignedTo: 'u1', inspectionDate: new Date('2027-01-10').toISOString(),
    }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('shows the API error and stays open', async () => {
    vi.mocked(createInspection).mockRejectedValueOnce(new Error('Project is archived'));
    const user = userEvent.setup();
    const { onClose } = renderModal();
    await user.type(screen.getByLabelText('Title *'), 'X');
    await user.type(screen.getByLabelText("What's being checked *"), 'Y');
    await user.click(screen.getByRole('button', { name: 'Create inspection' }));
    expect(await screen.findByText('Project is archived')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});
