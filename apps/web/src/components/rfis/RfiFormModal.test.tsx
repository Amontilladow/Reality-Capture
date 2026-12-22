import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactNode } from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ProjectMember } from '../../lib/api/projects.api';

vi.mock('../../lib/api/rfis.api', () => ({ createRfi: vi.fn(), uploadRfiAttachment: vi.fn() }));
vi.mock('../ui/RichTextEditor', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../ui/RichTextEditor')>();
  return {
    ...actual,
    RichTextEditor: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
      <textarea aria-label="Question" value={value} onChange={(e) => onChange(e.target.value)} />
    ),
  };
});

import { createRfi, uploadRfiAttachment } from '../../lib/api/rfis.api';
import { RfiFormModal } from './RfiFormModal';

const members = [
  { userId: 'u1', firstName: 'Ali', lastName: 'Hamad', email: 'ali@x.com' },
  { userId: 'u2', firstName: '', lastName: '', email: 'aws@x.com' },
] as ProjectMember[];

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

async function pick(user: ReturnType<typeof userEvent.setup>, combo: string, option: string) {
  await user.click(screen.getByRole('combobox', { name: combo }));
  await user.click(await screen.findByRole('option', { name: option }));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(createRfi).mockResolvedValue({ id: 'rfi-1' } as never);
  vi.mocked(uploadRfiAttachment).mockResolvedValue({} as never);
});

describe('RfiFormModal', () => {
  it('validates required fields in order before calling the API', async () => {
    const user = userEvent.setup();
    wrap(<RfiFormModal open onClose={vi.fn()} projectId="p1" members={members} />);
    const create = screen.getByRole('button', { name: 'Create RFI' });
    await user.click(create);
    expect(await screen.findByText('Subject is required.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Subject *'), 'Slab level clash');
    await user.click(create);
    expect(await screen.findByText('Question is required.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Question'), '<p>Which level governs?</p>');
    await user.click(create);
    expect(await screen.findByText('Discipline is required.')).toBeInTheDocument();
    await pick(user, 'Discipline *', 'Other');
    await user.click(create);
    expect(await screen.findByText('Please specify the discipline.')).toBeInTheDocument();
    expect(createRfi).not.toHaveBeenCalled();
  });

  it('treats an editor holding only empty paragraphs as no question', async () => {
    const user = userEvent.setup();
    wrap(<RfiFormModal open onClose={vi.fn()} projectId="p1" members={members} />);
    await user.type(screen.getByLabelText('Subject *'), 'S');
    fireEvent.change(screen.getByLabelText('Question'), { target: { value: '<p> </p>' } });
    await user.click(screen.getByRole('button', { name: 'Create RFI' }));
    expect(await screen.findByText('Question is required.')).toBeInTheDocument();
  });

  it('creates the RFI with trimmed values, hides impact details when "No", then uploads staged files and closes', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const { container } = wrap(
      <RfiFormModal open onClose={onClose} projectId="p1" members={members} raisedByOrganizationSlot="subcontractor" />,
    );
    expect(screen.getByText('Raising as: Subcontractor')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Subject *'), '  Slab level clash  ');
    fireEvent.change(screen.getByLabelText('Question'), { target: { value: '<p>Q</p>' } });
    await pick(user, 'Discipline *', 'Structural');
    await pick(user, 'Priority', 'High');
    await pick(user, 'Assignee', 'aws@x.com');

    // cost impact reveals its fields once it isn't "No"
    expect(screen.queryByPlaceholderText('Amount')).not.toBeInTheDocument();
    await pick(user, 'Cost impact', 'Potential');
    await user.type(screen.getByPlaceholderText('Amount'), '2500');
    await user.type(screen.getByPlaceholderText('Currency (e.g. USD)'), ' AED ');

    // drawing impact defaults its owner to the assignee
    await pick(user, 'Drawing/model updated', 'TBC (Awaiting Engineer Decision)');
    expect(screen.getByRole('combobox', { name: 'Drawing update owner' })).toHaveTextContent('aws@x.com');

    const fileInput = document.body.querySelector('input[type="file"][multiple]') as HTMLInputElement;
    const f1 = new File(['a'], 'sketch.pdf');
    const f2 = new File(['b'], 'photo.jpg');
    fireEvent.change(fileInput, { target: { files: [f1, f2] } });
    expect(screen.getByText('sketch.pdf')).toBeInTheDocument();
    await user.click(screen.getAllByTitle('Remove')[1]);
    expect(screen.queryByText('photo.jpg')).not.toBeInTheDocument();
    expect(container).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Create RFI' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(createRfi).toHaveBeenCalledWith('p1', {
      subject: 'Slab level clash', question: '<p>Q</p>', priority: 'high', discipline: 'structural', disciplineOther: undefined,
      costImpactLevel: 'potential', costImpactAmount: 2500, costImpactCurrency: 'AED', costImpactDescription: undefined,
      timeImpactLevel: 'no', timeImpactDays: undefined, timeImpactDescription: undefined,
      drawingImpactLevel: 'potential', drawingImpactDescription: undefined, drawingUpdateOwnerId: 'u2',
      assignedTo: 'u2', dueDate: undefined, raisedByOrganizationSlot: 'subcontractor',
    });
    expect(uploadRfiAttachment).toHaveBeenCalledTimes(1);
    expect(uploadRfiAttachment).toHaveBeenCalledWith('p1', 'rfi-1', f1, { kind: 'query' });
  });

  it('sends the "other" discipline text and shows API errors', async () => {
    const user = userEvent.setup();
    vi.mocked(createRfi).mockRejectedValueOnce(new Error('Server says no'));
    wrap(<RfiFormModal open onClose={vi.fn()} projectId="p1" members={members} />);
    await user.type(screen.getByLabelText('Subject *'), 'S');
    fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'Q' } });
    await pick(user, 'Discipline *', 'Other');
    await user.type(screen.getByLabelText('Please specify *'), '  Facade  ');
    await pick(user, 'Time impact', 'Yes');
    await user.type(screen.getByPlaceholderText('Days'), '14');
    await user.click(screen.getByRole('button', { name: 'Create RFI' }));
    expect(await screen.findByText('Server says no')).toBeInTheDocument();
    expect(createRfi).toHaveBeenCalledWith('p1', expect.objectContaining({
      discipline: 'other', disciplineOther: 'Facade', timeImpactLevel: 'yes', timeImpactDays: 14, raisedByOrganizationSlot: undefined,
    }));
  });

  it('prefills from initialValues when opened', () => {
    wrap(
      <RfiFormModal open onClose={vi.fn()} projectId="p1" members={members}
        initialValues={{ subject: 'AI draft subject', question: 'AI question', discipline: 'electrical', priority: 'critical' }}
      />,
    );
    expect(screen.getByLabelText('Subject *')).toHaveValue('AI draft subject');
    expect(screen.getByLabelText('Question')).toHaveValue('AI question');
    expect(screen.getByRole('combobox', { name: 'Discipline *' })).toHaveTextContent('Electrical');
  });

  it('resets the form and closes on Cancel', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    wrap(<RfiFormModal open onClose={onClose} projectId="p1" members={members} />);
    await user.type(screen.getByLabelText('Subject *'), 'typed');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalled();
    expect(screen.getByLabelText('Subject *')).toHaveValue('');
  });
});
