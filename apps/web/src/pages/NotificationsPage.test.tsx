import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../test/render';
import { useAuthStore } from '../store/auth.store';
import NotificationsPage from './NotificationsPage';
import * as api from '../lib/api/notifications.api';

vi.mock('../lib/api/notifications.api', async (orig) => ({
  ...(await orig<typeof import('../lib/api/notifications.api')>()),
  listNotifications: vi.fn(), markNotificationRead: vi.fn(), markAllNotificationsRead: vi.fn(),
  acknowledgeNotification: vi.fn(), lookupIssueProject: vi.fn(), getNotificationPreferences: vi.fn(),
  updateNotificationPreferences: vi.fn(), listEmailDeliveries: vi.fn(), listWhatsAppDeliveries: vi.fn(),
  markNotificationGroupRead: vi.fn(),
}));
vi.mock('../components/notifications/PushNotificationsCard', () => ({ PushNotificationsCard: () => <div>Push card</div> }));
vi.mock('../components/notifications/WhatsAppConsentCard', () => ({ WhatsAppConsentCard: () => <div>WhatsApp consent</div> }));
vi.mock('../lib/notification-sound', () => ({ isChimeEnabled: () => false, setChimeEnabled: vi.fn() }));

const now = new Date().toISOString();
const n = (over: Partial<api.Notification>): api.Notification => ({
  id: 'n1', type: 't', title: 'Title', createdAt: now, priority: 'normal', actionRequired: false, ...over,
});

const prefs: api.NotificationPreferences = {
  emailEnabled: true, whatsappEnabled: false, mutedCategories: ['rfi'], mobilePushPreview: 'generic', whatsappAvailable: true,
};

function setUser(companyRole: string) {
  useAuthStore.setState({ user: { id: 'u1', firstName: 'Moe', companyRole } as never });
}

function renderPage() {
  return renderWithProviders(<NotificationsPage />, {
    route: '/notifications', path: '/notifications',
    extraRoutes: { '/projects/:pid/rfis/:id': <div>RFI page</div>, '/projects/:pid/issues': <div>Issues page</div> },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  setUser('member');
  vi.mocked(api.getNotificationPreferences).mockResolvedValue(prefs);
  vi.mocked(api.updateNotificationPreferences).mockResolvedValue(prefs);
  vi.mocked(api.markNotificationRead).mockResolvedValue({} as never);
  vi.mocked(api.markAllNotificationsRead).mockResolvedValue({ updated: 3 });
  vi.mocked(api.acknowledgeNotification).mockResolvedValue({} as never);
  vi.mocked(api.markNotificationGroupRead).mockResolvedValue({ updated: 2 });
});

describe('NotificationsPage', () => {
  it('shows the empty state when nothing matches', async () => {
    vi.mocked(api.listNotifications).mockResolvedValue({ data: [], meta: { total: 0, totalPages: 1 } } as never);
    renderPage();
    expect(await screen.findByText('No notifications match the current filters.')).toBeInTheDocument();
    expect(api.listNotifications).toHaveBeenCalledWith({ search: undefined, category: undefined, unreadOnly: undefined, page: 1, perPage: 25 });
    expect(screen.queryByRole('tab', { name: 'Delivery logs' })).not.toBeInTheDocument();
  });

  it('lists notifications with badges, acknowledges and opens a project record', async () => {
    vi.mocked(api.listNotifications).mockResolvedValue({
      data: [
        n({ id: 'n1', title: 'RFI 12 answered', body: 'See reply', priority: 'high', category: 'rfi', resourceType: 'rfi', resourceId: 'r1', projectId: 'p1' }),
        n({ id: 'n2', title: 'Approve shop drawing', actionRequired: true, readAt: now }),
      ],
      meta: { total: 2, totalPages: 1 },
    } as never);
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByText('RFI 12 answered')).toBeInTheDocument();
    expect(screen.getByText('high')).toBeInTheDocument();
    expect(screen.getByText('Action required')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Acknowledge' }));
    await waitFor(() => expect(api.acknowledgeNotification).toHaveBeenCalledWith('n2'));
    await user.click(screen.getByText('RFI 12 answered'));
    expect(api.markNotificationRead).toHaveBeenCalledWith('n1');
    expect(await screen.findByText('RFI page')).toBeInTheDocument();
  });

  it('looks up the project of an issue notification without one', async () => {
    vi.mocked(api.listNotifications).mockResolvedValue({
      data: [n({ id: 'n3', title: 'Clash raised', readAt: now, resourceType: 'issue', resourceId: 'i7' })], meta: { total: 1, totalPages: 1 },
    } as never);
    vi.mocked(api.lookupIssueProject).mockResolvedValue({ id: 'i7', projectId: 'p9', issueNumber: 'ISS-7' });
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByText('Clash raised'));
    expect(await screen.findByText('Issues page')).toBeInTheDocument();
    expect(api.lookupIssueProject).toHaveBeenCalledWith('i7');
    expect(api.markNotificationRead).not.toHaveBeenCalled();
  });

  it('collapses a bulk drawing update into one group that can be marked read', async () => {
    vi.mocked(api.listNotifications).mockResolvedValue({
      data: [
        n({ id: 'a', title: 'YBV: drawing A updated', body: 'A-101 rev C', groupKey: 'g1' }),
        n({ id: 'b', title: 'YBV: drawing B updated', body: 'A-102 rev C', groupKey: 'g1' }),
      ],
      meta: { total: 2, totalPages: 1 },
    } as never);
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByText('YBV: 2 drawings updated')).toBeInTheDocument();
    expect(screen.queryByText('A-101 rev C')).not.toBeInTheDocument();
    await user.click(screen.getByText('YBV: 2 drawings updated'));
    expect(screen.getByText('A-101 rev C')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Mark group read' }));
    await waitFor(() => expect(api.markNotificationGroupRead).toHaveBeenCalledWith('g1'));
  });

  it('marks everything read and filters to unread only', async () => {
    vi.mocked(api.listNotifications).mockResolvedValue({ data: [], meta: { total: 0, totalPages: 1 } } as never);
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('No notifications match the current filters.');
    await user.click(screen.getByRole('button', { name: 'Mark all read' }));
    await waitFor(() => expect(api.markAllNotificationsRead).toHaveBeenCalled());
    await user.click(screen.getByLabelText('Unread only'));
    await waitFor(() => expect(api.listNotifications).toHaveBeenLastCalledWith(expect.objectContaining({ unreadOnly: true, page: 1 })));
  });

  it('pages through long histories', async () => {
    vi.mocked(api.listNotifications).mockResolvedValue({ data: [n({ readAt: now })], meta: { total: 60, totalPages: 3 } } as never);
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByText('Page 1 of 3 · 60 notifications')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(api.listNotifications).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })));
  });

  it('saves preference changes and toggles a muted category', async () => {
    vi.mocked(api.listNotifications).mockResolvedValue({ data: [], meta: { total: 0, totalPages: 1 } } as never);
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('tab', { name: 'Preferences' }));
    const email = await screen.findByLabelText('Email me high-priority and action-required notifications');
    expect(email).toBeChecked();
    await user.click(email);
    const lastPatch = () => vi.mocked(api.updateNotificationPreferences).mock.calls.at(-1)?.[0];
    await waitFor(() => expect(lastPatch()).toEqual({ emailEnabled: false }));
    await user.click(screen.getByLabelText('RFIs'));
    await waitFor(() => expect(lastPatch()).toEqual({ mutedCategories: [] }));
    await user.click(screen.getByLabelText('Issues'));
    await waitFor(() => expect(lastPatch()).toEqual({ mutedCategories: ['rfi', 'issue'] }));
    await user.click(screen.getByLabelText('Full text'));
    await waitFor(() => expect(lastPatch()).toEqual({ mobilePushPreview: 'full' }));
  });

  it('hides WhatsApp opt-in when the server cannot send it', async () => {
    vi.mocked(api.listNotifications).mockResolvedValue({ data: [], meta: { total: 0, totalPages: 1 } } as never);
    vi.mocked(api.getNotificationPreferences).mockResolvedValue({ ...prefs, whatsappAvailable: false });
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('tab', { name: 'Devices & WhatsApp' }));
    expect(await screen.findByTestId('whatsapp-unavailable')).toBeInTheDocument();
    expect(screen.getByText('Push card')).toBeInTheDocument();
    expect(screen.queryByText('WhatsApp consent')).not.toBeInTheDocument();
  });

  it('shows delivery logs to company admins only', async () => {
    setUser('company_admin');
    vi.mocked(api.listNotifications).mockResolvedValue({ data: [], meta: { total: 0, totalPages: 1 } } as never);
    vi.mocked(api.listEmailDeliveries).mockResolvedValue({
      data: [{ id: 'e1', toEmail: 'ali@m4.test', status: 'failed', attempts: 3, createdAt: now, notificationType: 't', notificationTitle: 'NCR raised' }],
      meta: { totalPages: 1 },
    } as never);
    vi.mocked(api.listWhatsAppDeliveries).mockResolvedValue({ data: [], meta: { totalPages: 1 } } as never);
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('tab', { name: 'Delivery logs' }));
    expect(await screen.findByText('ali@m4.test · NCR raised')).toBeInTheDocument();
    expect(screen.getByText('failed (3x)')).toBeInTheDocument();
    expect(screen.getByText('No WhatsApp deliveries yet.')).toBeInTheDocument();
    expect(api.listEmailDeliveries).toHaveBeenCalledWith({ page: 1, perPage: 10 });
  });
});
