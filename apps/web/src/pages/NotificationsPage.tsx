import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { WhatsAppConsentCard } from '../components/notifications/WhatsAppConsentCard';
import { groupNotifications, groupTitle } from '../lib/notification-groups';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../components/layout/PageHeader';
import { FilterTabs } from '../components/layout/PageTabs';
import { Listbox } from '../components/ui/Listbox';
import { useAuthStore } from '../store/auth.store';
import {
  listNotifications, markNotificationRead, markAllNotificationsRead, acknowledgeNotification,
  lookupIssueProject, getNotificationPreferences, updateNotificationPreferences,
  listEmailDeliveries, listWhatsAppDeliveries, markNotificationGroupRead,
  NOTIFICATION_CATEGORIES, type Notification, type NotificationCategory,
} from '../lib/notifications.api';
import { notificationRoute } from '@engineeringos/types';
import { PushNotificationsCard } from '../components/PushNotificationsCard';
import { isChimeEnabled, setChimeEnabled } from '../lib/notification-sound';
import { useDebouncedValue } from '../lib/useDebouncedValue';

const PER_PAGE = 25;
const ADMIN_LOG_PER_PAGE = 10;

const CATEGORY_LABELS: Record<NotificationCategory, string> = {
  drawing: 'Drawings', issue: 'Issues', ncr: 'NCR', sor: 'SOR', rfi: 'RFIs', submittal: 'Submittals',
  assignment: 'Assignments', approval: 'Approvals', deadline: 'Deadlines', announcement: 'Announcements',
  escalation: 'Escalations',
};

const PRIORITY_BADGE: Record<Notification['priority'], string> = {
  critical: 'bg-danger/15 text-danger', high: 'bg-warn/15 text-warn', normal: 'bg-base-700 text-ink-500',
};

function timeAgo(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

// Master spec section 4 channel 1: "notification history", "search and
// filtering" -- the bell dropdown only ever shows the last 10; this is the
// full, paginated record every notification the current user has ever
// received, filterable by category and free text.
export default function NotificationsPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const currentUser = useAuthStore((s) => s.user);
  const isCompanyAdmin = currentUser?.companyRole === 'company_admin' || currentUser?.companyRole === 'super_admin';
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search);
  const [category, setCategory] = useState('');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [page, setPage] = useState(1);
  // The list comes first; devices, preferences and delivery logs are tabs
  // (user test 19 Dec 2026: the settings cards pushed the list down).
  const [tab, setTab] = useState<'list' | 'devices' | 'preferences' | 'logs'>('list');
  const showPreferences = tab === 'preferences';
  const showAdminLogs = tab === 'logs';

  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput), 300);
    return () => clearTimeout(t);
  }, [searchInput]);
  useEffect(() => { setPage(1); }, [debouncedSearch, category, unreadOnly]);

  const listQuery = useQuery({
    queryKey: ['notifications-history', debouncedSearch, category, unreadOnly, page],
    queryFn: () => listNotifications({ search: debouncedSearch || undefined, category: category || undefined, unreadOnly: unreadOnly || undefined, page, perPage: PER_PAGE }),
  });

  const markReadMutation = useMutation({
    mutationFn: (id: string) => markNotificationRead(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications-history'] });
      queryClient.invalidateQueries({ queryKey: ['notifications-unread-count'] });
    },
  });

  const acknowledgeMutation = useMutation({
    mutationFn: (id: string) => acknowledgeNotification(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications-history'] });
      queryClient.invalidateQueries({ queryKey: ['notifications-unread-count'] });
    },
  });

  const markGroupReadMutation = useMutation({
    mutationFn: (key: string) => markNotificationGroupRead(key),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications-history'] });
      queryClient.invalidateQueries({ queryKey: ['notifications-unread-count'] });
      queryClient.invalidateQueries({ queryKey: ['notifications-list'] });
    },
  });

  const markAllReadMutation = useMutation({
    mutationFn: markAllNotificationsRead,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications-history'] });
      queryClient.invalidateQueries({ queryKey: ['notifications-unread-count'] });
    },
  });

  // Phase 4: per-user channel preferences.
  const preferencesQuery = useQuery({
    queryKey: ['notification-preferences'],
    queryFn: getNotificationPreferences,
    // Always loaded: it also says whether WhatsApp can send at all, which
    // decides whether the WhatsApp opt-in is offered.

  });
  const updatePreferencesMutation = useMutation({
    mutationFn: updateNotificationPreferences,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notification-preferences'] }),
  });

  const [chimeOn, setChimeOn] = useState(isChimeEnabled);

  function toggleMutedCategory(c: NotificationCategory) {
    const current = preferencesQuery.data?.mutedCategories ?? [];
    const next = current.includes(c) ? current.filter((x) => x !== c) : [...current, c];
    updatePreferencesMutation.mutate({ mutedCategories: next });
  }

  // Phase 4 admin console: delivery logs, company_admin only.
  const [emailLogPage, setEmailLogPage] = useState(1);
  const [whatsappLogPage, setWhatsappLogPage] = useState(1);
  const emailDeliveriesQuery = useQuery({
    queryKey: ['notification-email-deliveries', emailLogPage],
    queryFn: () => listEmailDeliveries({ page: emailLogPage, perPage: ADMIN_LOG_PER_PAGE }),
    enabled: showAdminLogs && isCompanyAdmin,
  });
  const whatsappDeliveriesQuery = useQuery({
    queryKey: ['notification-whatsapp-deliveries', whatsappLogPage],
    queryFn: () => listWhatsAppDeliveries({ page: whatsappLogPage, perPage: ADMIN_LOG_PER_PAGE }),
    enabled: showAdminLogs && isCompanyAdmin,
  });

  async function openNotification(n: Notification) {
    if (!n.readAt) markReadMutation.mutate(n.id);
    if (!n.resourceType || !n.resourceId) return;
    // A personal task needs no project: open My tasks directly.
    if (n.resourceType === 'user_task' || n.resourceType === 'request') {
      const route = notificationRoute(n.resourceType, n.projectId ?? '', n.resourceId);
      if (route) navigate(route);
      return;
    }
    if (n.projectId) {
      const route = notificationRoute(n.resourceType, n.projectId, n.resourceId);
      if (route) navigate(route);
      return;
    }
    if (n.resourceType === 'issue') {
      try {
        const issue = await lookupIssueProject(n.resourceId);
        navigate(`/projects/${issue.projectId}/issues?issueId=${n.resourceId}`);
      } catch {
        // Issue may have been deleted since the notification was created.
      }
    }
  }

  const notifications = listQuery.data?.data ?? [];
  const items = groupNotifications(notifications);
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  const total = listQuery.data?.meta?.total ?? 0;
  const totalPages = listQuery.data?.meta?.totalPages ?? 1;

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Notifications' }]}
        title="Notifications"
        subtitle="Everything the platform has notified you about, across every project."
        tabs={
          <FilterTabs
            label="Notifications"
            value={tab}
            onChange={setTab}
            tabs={[
              { value: 'list', label: 'Notifications' },
              { value: 'devices', label: 'Devices & WhatsApp' },
              { value: 'preferences', label: 'Preferences' },
              ...(isCompanyAdmin ? [{ value: 'logs' as const, label: 'Delivery logs' }] : []),
            ]}
          />
        }
        actions={
          <div className="flex items-center gap-2">
            <button onClick={() => markAllReadMutation.mutate()} disabled={markAllReadMutation.isPending} className="btn-secondary">
              Mark all read
            </button>
          </div>
        }
      />
      <div className="p-4 sm:p-6 space-y-4">
        {tab === 'devices' && (<>
        <PushNotificationsCard />
        {preferencesQuery.data?.whatsappAvailable === false ? (
          <div className="panel p-4 text-xs text-ink-500" data-testid="whatsapp-unavailable">
            WhatsApp updates aren't switched on for M4OS yet. You'll be able to opt in here once they are.
          </div>
        ) : (
          <WhatsAppConsentCard />
        )}
        </>)}
        {showPreferences && (
          <div className="panel p-4 space-y-4">
            <h3 className="text-sm font-semibold text-ink-100">Notification preferences</h3>
            {preferencesQuery.isLoading && <div className="text-xs text-ink-500">Loading…</div>}
            {preferencesQuery.data && (
              <>
                <div className="flex items-center gap-6 flex-wrap">
                  <label className="flex items-center gap-2 text-xs text-ink-300">
                    <input
                      type="checkbox" checked={preferencesQuery.data.emailEnabled}
                      onChange={(e) => updatePreferencesMutation.mutate({ emailEnabled: e.target.checked })}
                    />
                    Email me high-priority and action-required notifications
                  </label>
                  {preferencesQuery.data.whatsappAvailable !== false && (
                    <label className="flex items-center gap-2 text-xs text-ink-300">
                      <input
                        type="checkbox" checked={preferencesQuery.data.whatsappEnabled}
                        onChange={(e) => updatePreferencesMutation.mutate({ whatsappEnabled: e.target.checked })}
                      />
                      WhatsApp me critical notifications
                    </label>
                  )}
                  <label className="flex items-center gap-2 text-xs text-ink-300">
                    <input
                      type="checkbox" checked={chimeOn}
                      onChange={(e) => { setChimeEnabled(e.target.checked); setChimeOn(e.target.checked); }}
                    />
                    Play a sound for new notifications while M4OS is open (this device)
                  </label>
                </div>
                <div>
                  <div className="text-xs text-ink-500 mb-2">
                    Lock screen and phone notifications show (applies to browser and phone push):
                  </div>
                  <div className="flex items-center gap-4 flex-wrap">
                    {([['generic', 'Hidden: "You have a new notification."'], ['title', 'Title only'], ['full', 'Full text']] as const).map(([value, label]) => (
                      <label key={value} className="flex items-center gap-2 text-xs text-ink-300">
                        <input
                          type="radio" name="push-preview" checked={(preferencesQuery.data.mobilePushPreview ?? 'generic') === value}
                          onChange={() => updatePreferencesMutation.mutate({ mobilePushPreview: value })}
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-ink-500 mb-2">
                    Muted categories (critical notifications still come through regardless):
                  </div>
                  <div className="flex items-center gap-4 flex-wrap">
                    {NOTIFICATION_CATEGORIES.filter((c) => c !== 'escalation').map((c) => (
                      <label key={c} className="flex items-center gap-2 text-xs text-ink-300">
                        <input
                          type="checkbox" checked={preferencesQuery.data!.mutedCategories.includes(c)}
                          onChange={() => toggleMutedCategory(c)}
                        />
                        {CATEGORY_LABELS[c]}
                      </label>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {showAdminLogs && isCompanyAdmin && (
          <div className="panel p-4 space-y-4">
            <h3 className="text-sm font-semibold text-ink-100">Delivery logs</h3>
            <div>
              <div className="text-xs text-ink-500 mb-2">Email</div>
              <div className="divide-y divide-base-700/60 text-xs">
                {(emailDeliveriesQuery.data?.data ?? []).map((d) => (
                  <div key={d.id} className="py-2 flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-ink-300">{d.toEmail} · {d.notificationTitle}</span>
                    <span className="text-ink-500 ml-auto">{new Date(d.lastAttemptedAt ?? d.createdAt).toLocaleString()}</span>
                    <span className={`badge text-xs ${d.status === 'delivered' ? 'bg-ok/15 text-ok' : d.status === 'failed' ? 'bg-danger/15 text-danger' : 'bg-base-700 text-ink-500'}`}>
                      {d.status}{d.attempts > 1 ? ` (${d.attempts}x)` : ''}
                    </span>
                  </div>
                ))}
                {emailDeliveriesQuery.data?.data.length === 0 && <div className="py-2 text-ink-500">No email deliveries yet.</div>}
              </div>
              {(emailDeliveriesQuery.data?.meta?.totalPages ?? 1) > 1 && (
                <div className="flex items-center justify-end gap-2 mt-2">
                  <button onClick={() => setEmailLogPage((p) => Math.max(1, p - 1))} disabled={emailLogPage === 1} className="btn-ghost !px-2 !py-2 text-xs disabled:opacity-40">Previous</button>
                  <button onClick={() => setEmailLogPage((p) => p + 1)} disabled={emailLogPage >= (emailDeliveriesQuery.data?.meta?.totalPages ?? 1)} className="btn-ghost !px-2 !py-2 text-xs disabled:opacity-40">Next</button>
                </div>
              )}
            </div>
            <div>
              <div className="text-xs text-ink-500 mb-2">WhatsApp</div>
              <div className="divide-y divide-base-700/60 text-xs">
                {(whatsappDeliveriesQuery.data?.data ?? []).map((d) => (
                  <div key={d.id} className="py-2 flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-ink-300">{d.toPhone} · {d.notificationTitle}</span>
                    <span className="text-ink-500 ml-auto">{new Date(d.lastAttemptedAt ?? d.createdAt).toLocaleString()}</span>
                    <span className={`badge text-xs ${d.status === 'delivered' || d.status === 'read' || d.status === 'sent' ? 'bg-ok/15 text-ok' : d.status === 'failed' ? 'bg-danger/15 text-danger' : 'bg-base-700 text-ink-500'}`}>
                      {d.status}{d.attempts > 1 ? ` (${d.attempts}x)` : ''}
                    </span>
                  </div>
                ))}
                {whatsappDeliveriesQuery.data?.data.length === 0 && <div className="py-2 text-ink-500">No WhatsApp deliveries yet.</div>}
              </div>
              {(whatsappDeliveriesQuery.data?.meta?.totalPages ?? 1) > 1 && (
                <div className="flex items-center justify-end gap-2 mt-2">
                  <button onClick={() => setWhatsappLogPage((p) => Math.max(1, p - 1))} disabled={whatsappLogPage === 1} className="btn-ghost !px-2 !py-2 text-xs disabled:opacity-40">Previous</button>
                  <button onClick={() => setWhatsappLogPage((p) => p + 1)} disabled={whatsappLogPage >= (whatsappDeliveriesQuery.data?.meta?.totalPages ?? 1)} className="btn-ghost !px-2 !py-2 text-xs disabled:opacity-40">Next</button>
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'list' && (<>
        <div className="panel p-4 flex items-center gap-2 flex-wrap">
          <input
            type="text" placeholder="Search title or body…" value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className="field-input w-56 text-xs !py-2"
          />
          <Listbox aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)} className="field-input w-auto text-xs !py-2">
            <option value="">All categories</option>
            {NOTIFICATION_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
          </Listbox>
          <label className="flex items-center gap-2 text-xs text-ink-300">
            <input type="checkbox" checked={unreadOnly} onChange={(e) => setUnreadOnly(e.target.checked)} />
            Unread only
          </label>
        </div>

        {listQuery.isLoading && <div className="panel tick-frame p-10 text-center text-sm text-ink-500">Loading…</div>}

        {!listQuery.isLoading && (
          <>
            <div className="panel tick-frame divide-y divide-base-700/60">
              {notifications.length === 0 && <div className="px-4 py-10 text-center text-sm text-ink-500">No notifications match the current filters.</div>}
              {items.map((it) => it.kind === 'group' ? (
                <div key={it.groupKey} className={`px-4 py-4 ${it.unread > 0 ? 'bg-blueprint/5' : ''}`} data-testid="notification-group">
                  <div className="flex items-start justify-between gap-4 flex-wrap">
                    <button
                      onClick={() => setOpenGroups((s) => { const x = new Set(s); if (x.has(it.groupKey)) x.delete(it.groupKey); else x.add(it.groupKey); return x; })}
                      aria-expanded={openGroups.has(it.groupKey)} className="min-w-0 flex-1 text-left"
                    >
                      <span className={`text-sm ${it.unread > 0 ? 'text-ink-100 font-medium' : 'text-ink-300'}`}>{groupTitle(it)}</span>
                      <div className="text-xs text-ink-500 mt-0">{it.unread > 0 ? `${it.unread} unread · ` : ''}{timeAgo(it.latest.createdAt)} · {openGroups.has(it.groupKey) ? 'Hide' : 'Show'} each drawing</div>
                    </button>
                    {it.unread > 0 && (
                      <button onClick={() => markGroupReadMutation.mutate(it.groupKey)} disabled={markGroupReadMutation.isPending} className="btn-secondary !px-2 !py-2 text-xs shrink-0">Mark group read</button>
                    )}
                  </div>
                  {openGroups.has(it.groupKey) && (
                    <div className="mt-2 divide-y divide-base-700/60 border-t border-base-700/60">
                      {it.items.map((n) => (
                        <button key={n.id} onClick={() => openNotification(n)} className="block w-full text-left py-2">
                          <div className={`text-xs ${!n.readAt ? 'text-ink-100' : 'text-ink-300'}`}>{n.body ?? n.title}</div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : ((n) => (
                <div key={n.id} className={`px-4 py-4 flex items-start justify-between gap-4 flex-wrap ${!n.readAt ? 'bg-blueprint/5' : ''}`}>
                  <button onClick={() => openNotification(n)} className="min-w-0 flex-1 text-left">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`text-sm ${!n.readAt ? 'text-ink-100 font-medium' : 'text-ink-300'}`}>{n.title}</span>
                      <span className={`badge text-xs ${PRIORITY_BADGE[n.priority]}`}>{n.priority}</span>
                      {n.category && <span className="badge bg-base-700 text-ink-500 text-xs">{CATEGORY_LABELS[n.category]}</span>}
                      {n.actionRequired && !n.acknowledgedAt && <span className="badge bg-warn/15 text-warn text-xs">Action required</span>}
                    </div>
                    {n.body && <div className="text-xs text-ink-500 mt-0">{n.body}</div>}
                    <div className="text-xs text-ink-500 mt-0">{timeAgo(n.createdAt)}</div>
                  </button>
                  {n.actionRequired && !n.acknowledgedAt && (
                    <button
                      onClick={(e) => { e.stopPropagation(); acknowledgeMutation.mutate(n.id); }}
                      disabled={acknowledgeMutation.isPending}
                      className="btn-secondary !px-2 !py-2 text-xs shrink-0"
                    >
                      Acknowledge
                    </button>
                  )}
                </div>
              ))(it.notification))}
            </div>

            {totalPages > 1 && (
              <div className="flex items-center justify-between text-xs text-ink-500 px-2">
                <span>Page {page} of {totalPages} · {total} notification{total === 1 ? '' : 's'}</span>
                <div className="flex items-center gap-2">
                  <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1} className="btn-ghost !px-2 !py-2 disabled:opacity-40">Previous</button>
                  <button onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page === totalPages} className="btn-ghost !px-2 !py-2 disabled:opacity-40">Next</button>
                </div>
              </div>
            )}
          </>
        )}
        </>)}
      </div>
    </>
  );
}
