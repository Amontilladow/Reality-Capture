import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ReactNode } from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ProjectMember } from '../../lib/api/projects.api';
import type { IssueDetailItem } from '../../lib/api/issues.api';

vi.mock('../../lib/api/issues.api', () => ({ createIssue: vi.fn(), updateIssue: vi.fn(), addEvidenceCapture: vi.fn(), uploadIssueAttachment: vi.fn() }));
vi.mock('../../lib/api/captures.api', () => ({ uploadCapture: vi.fn() }));
vi.mock('../hierarchy/BuildingLevelRoomPicker', () => ({
  BuildingLevelRoomPicker: ({ onChange }: { onChange: (v: unknown) => void }) => (
    <button type="button" onClick={() => onChange({ buildingId: 'b1', levelId: 'l1', locationId: 'loc1' })}>pick place</button>
  ),
}));

import * as issuesApi from '../../lib/api/issues.api';
import { uploadCapture } from '../../lib/api/captures.api';
import { useToastStore } from '../../store/toast.store';
import { deadlineFromDateInput } from '../../lib/constants/issue-constants';
import { IssueFormModal } from './IssueFormModal';

const api = vi.mocked(issuesApi);
const members = [{ userId: 'u1', firstName: 'Ali', lastName: 'Hamad', email: 'a@x.com', role: 'project_manager' }] as ProjectMember[];

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

async function pick(user: ReturnType<typeof userEvent.setup>, combo: string, option: string | RegExp) {
  await user.click(screen.getByRole('combobox', { name: combo }));
  await user.click(await screen.findByRole('option', { name: option }));
}

beforeEach(() => {
  vi.clearAllMocks();
  URL.createObjectURL = vi.fn(() => 'blob:preview');
  URL.revokeObjectURL = vi.fn();
  api.createIssue.mockResolvedValue({ id: 'iss-1' } as never);
  api.updateIssue.mockResolvedValue({} as never);
});
afterEach(() => { useToastStore.setState({ toasts: [] } as never); });

describe('IssueFormModal', () => {
  it('requires title, discipline and deadline', async () => {
    const user = userEvent.setup();
    wrap(<IssueFormModal open onClose={vi.fn()} projectId="p1" members={members} hierarchy={[]} />);
    const create = screen.getByRole('button', { name: 'Create issue' });
    await user.click(create);
    expect(await screen.findByText('Title is required.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Title *'), 'Duct clash');
    await user.click(create);
    expect(await screen.findByText('Discipline is required.')).toBeInTheDocument();
    await pick(user, 'Discipline *', 'MEP');
    await user.click(create);
    expect(await screen.findByText('Deadline is required.')).toBeInTheDocument();
    expect(api.createIssue).not.toHaveBeenCalled();
  });

  it('creates an issue with location, element, camera view and an end-of-day deadline', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    wrap(
      <IssueFormModal
        open onClose={onClose} projectId="p1" members={members} hierarchy={[]}
        defaultElementId="el-9" defaultElementName="Duct D-3"
        viewState={{ modelId: 'm1', cameraPosition: { x: 1, y: 2, z: 3 }, cameraTarget: { x: 4, y: 5, z: 6 }, screenshotStorageKey: 'shot.png' }}
      />,
    );
    expect(screen.getByText('Duct D-3')).toBeInTheDocument();
    expect(screen.getByText(/3D view captured with screenshot/)).toBeInTheDocument();
    await user.type(screen.getByLabelText('Title *'), '  Duct clash  ');
    await pick(user, 'Discipline *', 'Structural');
    await pick(user, 'Type', 'Coordination clash');
    await pick(user, 'Assignee', /Ali Hamad/);
    fireEvent.change(screen.getByLabelText('Deadline *'), { target: { value: '2026-12-31' } });
    await user.click(screen.getByRole('button', { name: 'pick place' }));
    await user.click(screen.getByRole('button', { name: 'Create issue' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.createIssue).toHaveBeenCalledWith('p1', {
      issueType: 'coordination_clash', title: 'Duct clash', description: undefined, priority: 'medium', discipline: 'STR',
      category: undefined, buildingId: 'b1', levelId: 'l1', locationId: 'loc1', assignedTo: 'u1', elementId: 'el-9',
      deadline: deadlineFromDateInput('2026-12-31'), modelId: 'm1',
      cameraPosX: 1, cameraPosY: 2, cameraPosZ: 3, cameraTargetX: 4, cameraTargetY: 5, cameraTargetZ: 6,
      screenshotStorageKey: 'shot.png',
    });
    expect(uploadCapture).not.toHaveBeenCalled();
  });

  it('uploads picked photos as evidence captures after creating the issue', async () => {
    const user = userEvent.setup();
    vi.mocked(uploadCapture).mockResolvedValueOnce({ id: 'cap-1' } as never).mockResolvedValueOnce({ id: 'cap-2' } as never);
    api.addEvidenceCapture.mockResolvedValue({} as never);
    const onClose = vi.fn();
    wrap(<IssueFormModal open onClose={onClose} projectId="p1" members={members} hierarchy={[]} draftValues={{ title: 'Crack', discipline: 'CIV', deadline: '2026-12-31' }} />);
    const input = document.body.querySelector('input[type="file"][multiple]') as HTMLInputElement;
    const a = new File(['a'], 'a.jpg', { type: 'image/jpeg' });
    const b = new File(['b'], 'b.jpg', { type: 'image/jpeg' });
    const c = new File(['c'], 'c.jpg', { type: 'image/jpeg' });
    fireEvent.change(input, { target: { files: [a, b, c] } });
    expect(screen.getByText('Photos, videos and documents (3)')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove c.jpg' }));
    expect(URL.revokeObjectURL).toHaveBeenCalled();
    expect(screen.getByText('Photos, videos and documents (2)')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create issue' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(uploadCapture).toHaveBeenNthCalledWith(1, 'p1', a, { captureType: 'photo_standard', locationId: undefined, title: 'Evidence: Crack' });
    expect(api.addEvidenceCapture).toHaveBeenNthCalledWith(1, 'p1', 'iss-1', 'cap-1');
    expect(api.addEvidenceCapture).toHaveBeenNthCalledWith(2, 'p1', 'iss-1', 'cap-2');
  });

  it('still closes and reports a toast when a photo upload fails after the issue is saved', async () => {
    const user = userEvent.setup();
    vi.mocked(uploadCapture).mockRejectedValue(new Error('Network down.'));
    const show = vi.spyOn(useToastStore.getState(), 'show');
    const onClose = vi.fn();
    wrap(<IssueFormModal open onClose={onClose} projectId="p1" members={members} hierarchy={[]} draftValues={{ title: 'Crack', discipline: 'CIV', deadline: '2026-12-31' }} />);
    const input = document.body.querySelector('input[type="file"][multiple]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['a'], 'a.jpg', { type: 'image/jpeg' })] } });
    await user.click(screen.getByRole('button', { name: 'Create issue' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(show).toHaveBeenCalledWith(expect.stringContaining('Issue saved, but 1 of 1 file(s) could not be attached: Network down.'), 'danger');
  });

  it('attaches videos and scanned documents to the new issue as files', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    wrap(<IssueFormModal open onClose={onClose} projectId="p1" members={members} hierarchy={[]} draftValues={{ title: 'Crack', discipline: 'CIV', deadline: '2026-12-31' }} />);
    const input = document.body.querySelector('input[type="file"][multiple]') as HTMLInputElement;
    const video = new File(['v'], 'site.mp4', { type: 'video/mp4' });
    const scan = new File(['s'], 'note.pdf', { type: 'application/pdf' });
    fireEvent.change(input, { target: { files: [video, scan] } });
    await user.click(screen.getByRole('button', { name: 'Create issue' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.uploadIssueAttachment).toHaveBeenNthCalledWith(1, 'p1', 'iss-1', video);
    expect(api.uploadIssueAttachment).toHaveBeenNthCalledWith(2, 'p1', 'iss-1', scan);
    expect(uploadCapture).not.toHaveBeenCalled();
  });

  it('edits an existing issue via updateIssue, without type or photo fields', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const issue = {
      id: 'iss-7', title: 'Old title', description: 'desc', issueType: 'defect', priority: 'high', discipline: 'ARC',
      category: 'design_issue', assignedTo: 'u1', buildingId: 'b1', levelId: '', locationId: '', deadline: '2026-12-20T19:59:59.000Z',
    } as unknown as IssueDetailItem;
    wrap(<IssueFormModal open onClose={onClose} projectId="p1" members={members} hierarchy={[]} issue={issue} />);
    expect(screen.getByText('Edit issue')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Type' })).not.toBeInTheDocument();
    expect(screen.queryByText('+ Add file')).not.toBeInTheDocument();
    const title = screen.getByLabelText('Title *');
    expect(title).toHaveValue('Old title');
    await user.clear(title);
    await user.type(title, 'New title');
    await pick(user, 'Priority', 'Low');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.updateIssue).toHaveBeenCalledWith('p1', 'iss-7', expect.objectContaining({
      title: 'New title', description: 'desc', priority: 'low', discipline: 'ARC', category: 'design_issue',
      buildingId: 'b1', levelId: undefined, locationId: undefined, assignedTo: 'u1',
    }));
    expect(api.createIssue).not.toHaveBeenCalled();
  });

  it('shows the API error message when saving fails', async () => {
    const user = userEvent.setup();
    api.createIssue.mockRejectedValue(new Error('Forbidden'));
    wrap(<IssueFormModal open onClose={vi.fn()} projectId="p1" members={members} hierarchy={[]} draftValues={{ title: 'X', discipline: 'MEP', deadline: '2026-12-31' }} />);
    await user.click(screen.getByRole('button', { name: 'Create issue' }));
    expect(await screen.findByText('Forbidden')).toBeInTheDocument();
  });
});
