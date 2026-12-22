import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactNode } from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { SnagListItem } from '../../lib/api/snagging.api';

vi.mock('../../lib/api/snagging.api', () => ({
  getSnagItem: vi.fn(), updateSnagItem: vi.fn(), deleteSnagItem: vi.fn(), getSnagActivities: vi.fn(),
  addSnagComment: vi.fn(), forwardSnag: vi.fn(), forceSnagStatus: vi.fn(), uploadSnagAttachment: vi.fn(), verifySnagItem: vi.fn(),
}));
vi.mock('../../lib/api/projects.api', () => ({ getMembers: vi.fn() }));
vi.mock('../../store/confirm.store', () => ({ confirmDialog: vi.fn() }));
vi.mock('../email/EmailComposerModal', () => ({
  EmailComposerModal: ({ open, prefill }: { open: boolean; prefill: { subject: string } }) =>
    open ? <div data-testid="composer">{prefill.subject}</div> : null,
}));
vi.mock('../email/EmailHistoryList', () => ({ EmailHistoryList: () => <div>email history</div> }));
vi.mock('../risk/RiskIntelligenceSection', () => ({ InlineRiskAssessment: () => <div>risk assessment</div> }));

import * as snagApi from '../../lib/api/snagging.api';
import { getMembers } from '../../lib/api/projects.api';
import { confirmDialog } from '../../store/confirm.store';
import { useAuthStore } from '../../store/auth.store';
import { SnagDetail } from './SnagDetail';

const api = vi.mocked(snagApi);

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

function snag(over: Partial<SnagListItem> = {}): SnagListItem {
  return {
    id: 's1', companyId: 'c1', projectId: 'p1', snagNumber: 'SNG-012', title: 'Chipped tile at lobby',
    description: 'Replace the chipped tile', trade: 'Finishes', location: 'Lobby', priority: 'high', status: 'open',
    createdBy: 'u0', createdByName: 'Rahul', assignedToName: undefined,
    createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
    ...over,
  } as SnagListItem;
}

function renderDetail(extra: Partial<{ onBack: () => void; onEdit: (s: SnagListItem) => void }> = {}) {
  const props = { onBack: vi.fn(), onEdit: vi.fn(), ...extra };
  wrap(<SnagDetail projectId="p1" snagId="s1" {...props} />);
  return props;
}

beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.setState({ user: { id: 'u1', companyRole: 'site_engineer' } as never });
  api.getSnagItem.mockResolvedValue(snag());
  api.getSnagActivities.mockResolvedValue([]);
  vi.mocked(getMembers).mockResolvedValue([{ userId: 'u2', firstName: 'Sara', lastName: '', email: 's@x.com' }] as never);
});

describe('SnagDetail', () => {
  it('shows "not found" when the snag does not load', async () => {
    api.getSnagItem.mockResolvedValue(undefined as never);
    renderDetail();
    expect(await screen.findByText('Snag item not found.')).toBeInTheDocument();
  });

  it('renders the header, details and an empty activity log', async () => {
    renderDetail();
    expect(await screen.findByText('Chipped tile at lobby')).toBeInTheDocument();
    expect(screen.getByText('SNG-012')).toBeInTheDocument();
    expect(screen.getByText('Replace the chipped tile')).toBeInTheDocument();
    expect(screen.getByText('Rahul')).toBeInTheDocument();
    expect(screen.getByText('Unassigned')).toBeInTheDocument();
    expect(await screen.findByText('No activity yet.')).toBeInTheDocument();
    // an open snag offers "Mark as fixed" and "Void" but not "Verify"
    expect(screen.getByRole('button', { name: /Mark as fixed/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Verify$/ })).not.toBeInTheDocument();
    // non-managers get no admin override
    expect(screen.queryByText('Admin override')).not.toBeInTheDocument();
  });

  it('marks an open snag fixed through the generic update', async () => {
    const user = userEvent.setup();
    api.updateSnagItem.mockResolvedValue({} as never);
    renderDetail();
    await user.click(await screen.findByRole('button', { name: /Mark as fixed/ }));
    await waitFor(() => expect(api.updateSnagItem).toHaveBeenCalledWith('p1', 's1', { status: 'fixed' }));
  });

  it('verifies a fixed snag through the dedicated endpoint, and hides Void once void', async () => {
    const user = userEvent.setup();
    api.getSnagItem.mockResolvedValue(snag({ status: 'fixed', fixedAt: '2026-12-02T10:00:00Z' }));
    api.verifySnagItem.mockRejectedValue(new Error('Not allowed'));
    renderDetail();
    await user.click(await screen.findByRole('button', { name: /Verify/ }));
    await waitFor(() => expect(api.verifySnagItem).toHaveBeenCalledWith('p1', 's1'));
    expect(await screen.findByText('Not allowed')).toBeInTheDocument();
    expect(screen.getByText('Fixed', { selector: 'span.text-ink-500' })).toBeInTheDocument();
  });

  it('hides Void for a void snag', async () => {
    api.getSnagItem.mockResolvedValue(snag({ status: 'void' }));
    renderDetail();
    await screen.findByText('Chipped tile at lobby');
    expect(screen.queryByRole('button', { name: /^Void$/ })).not.toBeInTheDocument();
  });

  it('adds a trimmed comment with Enter', async () => {
    const user = userEvent.setup();
    api.addSnagComment.mockResolvedValue({} as never);
    renderDetail();
    const input = await screen.findByPlaceholderText('Add a comment…');
    expect(screen.getByRole('button', { name: /Send$/ })).toBeDisabled();
    await user.type(input, '  please fix today  {Enter}');
    await waitFor(() => expect(api.addSnagComment).toHaveBeenCalledWith('p1', 's1', 'please fix today'));
    await waitFor(() => expect(input).toHaveValue(''));
  });

  it('forwards to a chosen member with an optional note', async () => {
    const user = userEvent.setup();
    api.forwardSnag.mockResolvedValue({} as never);
    renderDetail();
    await user.click(await screen.findByRole('button', { name: /^Forward$/ }));
    const send = screen.getByRole('button', { name: /Send forward/ });
    expect(send).toBeDisabled();
    await user.click(screen.getByRole('combobox', { name: 'Forward to' }));
    await user.click(await screen.findByRole('option', { name: 'Sara' }));
    await user.type(screen.getByPlaceholderText('Optional note…'), 'FYI');
    await user.click(send);
    await waitFor(() => expect(api.forwardSnag).toHaveBeenCalledWith('p1', 's1', { toUserId: 'u2', comment: 'FYI' }));
  });

  it('lets managers force a status', async () => {
    const user = userEvent.setup();
    useAuthStore.setState({ user: { id: 'u1', companyRole: 'company_admin' } as never });
    api.forceSnagStatus.mockResolvedValue({} as never);
    renderDetail();
    expect(await screen.findByText('Admin override')).toBeInTheDocument();
    await user.click(screen.getByRole('combobox', { name: 'Force status' }));
    await user.click(await screen.findByRole('option', { name: 'Verified' }));
    await user.click(screen.getByRole('button', { name: /^Force$/ }));
    await waitFor(() => expect(api.forceSnagStatus).toHaveBeenCalledWith('p1', 's1', 'verified'));
  });

  it('deletes only after confirmation and then goes back', async () => {
    const user = userEvent.setup();
    vi.mocked(confirmDialog).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    api.deleteSnagItem.mockResolvedValue({} as never);
    const props = renderDetail();
    const del = await screen.findByRole('button', { name: /^Delete$/ });
    await user.click(del);
    expect(api.deleteSnagItem).not.toHaveBeenCalled();
    await user.click(del);
    await waitFor(() => expect(api.deleteSnagItem).toHaveBeenCalledWith('p1', 's1'));
    await waitFor(() => expect(props.onBack).toHaveBeenCalled());
  });

  it('opens the email composer prefilled with the snag number and title, and Edit passes the snag', async () => {
    const user = userEvent.setup();
    const props = renderDetail();
    await user.click(await screen.findByRole('button', { name: /^Email$/ }));
    expect(screen.getByTestId('composer')).toHaveTextContent('SNG-012: Chipped tile at lobby');
    await user.click(screen.getByRole('button', { name: /^Edit$/ }));
    expect(props.onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 's1' }));
  });

  it('labels activity types and uploads attachments with the optional note', async () => {
    api.getSnagActivities.mockResolvedValue([
      { id: 'a1', activityType: 'status_change', fromValue: 'open', toValue: 'fixed', performedByName: 'Ali', createdAt: '2026-12-01T00:00:00Z' },
      { id: 'a2', activityType: 'status_force', fromValue: undefined, toValue: 'void', performedByName: null, createdAt: '2026-12-01T00:00:00Z' },
      { id: 'a3', activityType: 'forward', performedByName: 'Sara', createdAt: '2026-12-01T00:00:00Z' },
      { id: 'a4', activityType: 'comment', performedByName: 'Sara', content: 'done', attachmentName: 'fix.jpg', attachmentSizeBytes: 2048, createdAt: '2026-12-01T00:00:00Z' },
    ] as never);
    api.uploadSnagAttachment.mockResolvedValue({} as never);
    const user = userEvent.setup();
    const { container } = { container: document.body };
    renderDetail();
    expect(await screen.findByText('changed status: open → fixed')).toBeInTheDocument();
    expect(screen.getByText('force-changed status: ? → void')).toBeInTheDocument();
    expect(screen.getByText('Someone')).toBeInTheDocument();
    expect(screen.getByText('forwarded the snag item')).toBeInTheDocument();
    expect(screen.getByText('commented')).toBeInTheDocument();
    expect(screen.getByText('fix.jpg')).toBeInTheDocument();
    expect(screen.getByText('Activity (4)')).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText('Attachment note (optional)…'), 'after fix');
    const input = container.querySelector('label input[type="file"]') as HTMLInputElement;
    const file = new File(['x'], 'a.pdf', { type: 'application/pdf' });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(api.uploadSnagAttachment).toHaveBeenCalledWith('p1', 's1', file, 'after fix'));
  });
});
