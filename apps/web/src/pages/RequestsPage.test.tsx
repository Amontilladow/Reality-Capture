import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import RequestsPage from './RequestsPage';
import * as api from '../lib/api/requests.api';
import { useAuthStore } from '../store/auth.store';

vi.mock('../lib/api/requests.api', async (orig) => ({
  ...(await orig<typeof import('../lib/api/requests.api')>()),
  getRequestMeta: vi.fn(),
  listMyRequests: vi.fn(),
  getRequestInbox: vi.fn(),
}));
vi.mock('../components/requests/RequestForm', () => ({
  RequestForm: ({ type, onCreated, onClose }: { type: { name: string }; onCreated: (id: string) => void; onClose: () => void }) => (
    <div>
      <p>Form for {type.name}</p>
      <button onClick={() => onCreated('new-1')}>Fake submit</button>
      <button onClick={onClose}>Fake close</button>
    </div>
  ),
}));
vi.mock('../components/requests/RequestDetailModal', () => ({
  RequestDetailModal: ({ id, onClose }: { id: string; onClose: () => void }) => (
    <div><p>Detail {id}</p><button onClick={onClose}>Close detail</button></div>
  ),
}));
vi.mock('../components/requests/RequestsSettings', () => ({
  RequestsSettings: ({ isAdmin }: { isAdmin: boolean }) => <p>Settings admin={String(isAdmin)}</p>,
}));

const meta = {
  types: [
    { id: 't1', name: 'Annual leave', isActive: true, chain: [{ label: 'Manager' }, { label: 'HR' }] },
    { id: 't2', name: 'Old form', isActive: false, chain: [] },
  ],
};
const leave = {
  id: 'q1', number: 7, typeKind: 'leave', typeName: 'Annual leave', requesterFirstName: 'Ali', requesterLastName: 'Hamad',
  data: { leaveType: 'Annual', from: '2026-12-24', to: '2026-12-28', totalDays: 3 }, status: 'pending', waitingFor: 'HR',
  submittedAt: '2026-12-20T10:00:00Z',
};
const it_ = {
  id: 'q2', number: 12, typeKind: 'it', typeName: 'IT equipment', requesterFirstName: 'Sara', requesterLastName: 'K',
  data: { team: 'mep', items: [{}, {}], reason: 'new hire' }, status: 'approved', stepId: 's1', stepLabel: 'IT manager',
  submittedAt: '2026-12-19T10:00:00Z',
};

function renderPage(url = '/requests') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[url]}><RequestsPage /></MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('RequestsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getRequestMeta).mockResolvedValue(meta as never);
    vi.mocked(api.listMyRequests).mockResolvedValue([leave] as never);
    vi.mocked(api.getRequestInbox).mockResolvedValue([it_] as never);
    useAuthStore.setState({ user: { id: 'u1', companyRole: 'member' } as never });
  });

  it('lists only active request types with their approval chain', async () => {
    renderPage();
    expect(await screen.findByText('Annual leave')).toBeInTheDocument();
    expect(screen.getByText('Manager → HR')).toBeInTheDocument();
    expect(screen.queryByText('Old form')).toBeNull();
  });

  it('opens the form for a type, and a created request switches to My requests with its detail', async () => {
    renderPage();
    fireEvent.click(await screen.findByText('Annual leave'));
    expect(screen.getByText('Form for Annual leave')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Fake submit'));
    expect(await screen.findByText('Detail new-1')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /my requests/i })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByText('Form for Annual leave')).toBeNull();
  });

  it('shows my requests with reference, leave summary and who it waits for', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: /my requests/i }));
    expect(await screen.findByText('LV-0007')).toBeInTheDocument();
    expect(screen.getByText('Annual leave · 2026-12-24 to 2026-12-28 · 3 days')).toBeInTheDocument();
    expect(screen.getByText('Waiting for HR')).toBeInTheDocument();
    expect(screen.getByText('Pending')).toBeInTheDocument();
  });

  it('shows the approvals inbox with a count badge, IT summary and the step waiting for me', async () => {
    renderPage();
    const tab = screen.getByRole('tab', { name: /approvals/i });
    await waitFor(() => expect(within(tab).getByText('1')).toBeInTheDocument());
    fireEvent.click(tab);
    expect(await screen.findByText('IT-0012')).toBeInTheDocument();
    expect(screen.getByText('MEP Team · 2 item(s) · new hire')).toBeInTheDocument();
    expect(screen.getByText('Waiting for you: IT manager')).toBeInTheDocument();
    expect(screen.getByText('Approved')).toBeInTheDocument();
  });

  it('filters by team and refetches with it', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: /my requests/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Civil' }));
    await waitFor(() => expect(api.listMyRequests).toHaveBeenCalledWith('civil'));
    expect(screen.getByRole('button', { name: 'Civil' })).toHaveAttribute('aria-pressed', 'true');
    expect(api.listMyRequests).toHaveBeenCalledWith(undefined);
  });

  it('says when a list is empty', async () => {
    vi.mocked(api.listMyRequests).mockResolvedValue([]);
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: /my requests/i }));
    expect(await screen.findByText('Nothing here yet.')).toBeInTheDocument();
  });

  it('opens a request from the list and from the ?id= link, landing on My requests', async () => {
    renderPage('/requests?id=q1');
    expect(await screen.findByText('Detail q1')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /my requests/i })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByText('Close detail'));
    expect(screen.queryByText('Detail q1')).toBeNull();
    fireEvent.click(await screen.findByText('LV-0007'));
    expect(screen.getByText('Detail q1')).toBeInTheDocument();
  });

  it('passes admin rights to settings only for company admins', () => {
    const { unmount } = renderPage();
    fireEvent.click(screen.getByRole('tab', { name: /settings/i }));
    expect(screen.getByText('Settings admin=false')).toBeInTheDocument();
    unmount();
    useAuthStore.setState({ user: { id: 'u1', companyRole: 'company_admin' } as never });
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: /settings/i }));
    expect(screen.getByText('Settings admin=true')).toBeInTheDocument();
  });
});
