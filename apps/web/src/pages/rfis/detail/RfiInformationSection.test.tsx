import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RfiInformationSection } from './RfiInformationSection';
import { EMPTY_RFI_IMPACT_DRAFT } from '../../../lib/rfi-impact-draft';

const rfi = {
  id: 'r1', rfiNumber: 'P-RFI-012', discipline: 'structural', priority: 'critical',
  createdByName: 'Sami', assignedToName: null, dueDate: undefined, createdAt: '2026-12-01T10:00:00Z',
  costImpactLevel: 'yes', costImpactAmount: 900, costImpactCurrency: 'AED',
  timeImpactLevel: 'no', drawingImpactLevel: 'yes', drawingUpdateOwnerName: null,
};
const members = [
  { userId: 'u1', firstName: 'Lina', lastName: 'Haddad', email: 'lina@x.ae' },
  { userId: 'u2', firstName: '', lastName: '', email: 'nameless@x.ae' },
];

function renderSection(opts: { canEdit: boolean; rfi?: Record<string, unknown>; draft?: Record<string, unknown>; saving?: boolean }) {
  const setField = vi.fn(); const onSave = vi.fn();
  render(
    <RfiInformationSection
      rfi={{ ...rfi, ...opts.rfi } as never}
      draft={{ ...EMPTY_RFI_IMPACT_DRAFT, ...opts.draft } as never}
      setField={setField as never}
      members={members as never}
      canEdit={opts.canEdit}
      onSave={onSave}
      saving={opts.saving ?? false}
    />,
  );
  return { setField, onSave };
}

describe('RfiInformationSection', () => {
  it('shows the facts with fallbacks for a reader', () => {
    renderSection({ canEdit: false });
    expect(screen.getByText('P-RFI-012')).toBeInTheDocument();
    expect(screen.getByText('Structural')).toBeInTheDocument();
    expect(screen.getByText('Critical')).toBeInTheDocument();
    expect(screen.getByText('Sami')).toBeInTheDocument();
    expect(screen.getAllByText('Unassigned').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText('Answered')).toBeNull();
    expect(screen.queryByRole('button', { name: /save/i })).toBeNull();
  });

  it('shows read-only impacts and the drawing owner falling back to the assignee', () => {
    renderSection({ canEdit: false, rfi: { assignedToName: 'Karim' } });
    expect(screen.getByText('AED 900')).toBeInTheDocument();
    expect(screen.getByText(/Owner:/)).toHaveTextContent('Owner: Karim');
  });

  it('hides the drawing owner when there is no drawing impact and shows the answered date', () => {
    renderSection({ canEdit: false, rfi: { drawingImpactLevel: 'no', answeredAt: '2026-12-03T10:00:00Z', discipline: undefined } });
    expect(screen.queryByText(/Owner:/)).toBeNull();
    expect(screen.getByText('Answered')).toBeInTheDocument();
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(2); // discipline + due date
  });

  it('gives an editor the Save button and editors, and saves', () => {
    const { onSave } = renderSection({ canEdit: true });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    expect(onSave).toHaveBeenCalled();
    expect(screen.getAllByRole('combobox', { name: 'Level' })).toHaveLength(3);
    // drawing level "no" in the draft: owner picker hidden
    expect(screen.queryByRole('combobox', { name: 'Drawing update owner' })).toBeNull();
  });

  it('disables Save while saving', () => {
    renderSection({ canEdit: true, saving: true });
    expect(screen.getByRole('button', { name: /saving/i })).toBeDisabled();
  });

  it('routes editor changes to the matching draft fields', () => {
    const { setField } = renderSection({ canEdit: true, draft: { costImpactLevel: 'yes', timeImpactLevel: 'yes' } });
    fireEvent.change(screen.getByPlaceholderText('Currency'), { target: { value: 'AED' } });
    fireEvent.change(screen.getByPlaceholderText('Estimated amount (optional)'), { target: { value: '5' } });
    fireEvent.change(screen.getByPlaceholderText('Estimated days (optional)'), { target: { value: '2' } });
    expect(setField).toHaveBeenCalledWith('costImpactCurrency', 'AED');
    expect(setField).toHaveBeenCalledWith('costImpactAmount', '5');
    expect(setField).toHaveBeenCalledWith('timeImpactDays', '2');
  });

  it('lets an editor pick the drawing update owner, naming members by name or email', async () => {
    const { setField } = renderSection({ canEdit: true, draft: { drawingImpactLevel: 'yes' } });
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox', { name: 'Drawing update owner' }));
    expect(screen.getByRole('option', { name: 'nameless@x.ae' })).toBeInTheDocument();
    await user.click(screen.getByRole('option', { name: 'Lina Haddad' }));
    expect(setField).toHaveBeenCalledWith('drawingUpdateOwnerId', 'u1');
  });
});
