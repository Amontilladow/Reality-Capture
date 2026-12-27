import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../../components/layout/PageHeader';
import { HelpLink } from '../../components/help/HelpLink';
import { Alert } from '../../components/ui/Alert';
import { StatusBadge } from '../../components/ui/Badge';
import type { StatusTone } from '../../lib/status-tone';
import { SettingsLayout, SettingsSection } from '../../components/ui/Settings';
import {
  getOutlookStatus, getOutlookAuthorizeUrl, testOutlookConnection, disconnectOutlook,
  getGmailStatus, getGmailAuthorizeUrl, testGmailConnection, disconnectGmail,
} from '../../lib/api/email-integration.api';
import { apiErrorMessage } from '../../lib/api/client';
import { AddAccountModal } from '../../components/mail/AddAccountModal';
import { getMailStatus, listMailAccounts, removeMailAccount } from '../../lib/api/mail.api';
import type { EmailIntegrationStatus, EmailIntegrationStatusValue } from '@engineeringos/types';
import { emailKeys, mailKeys } from '../../lib/query-keys';

// Phase 3C/3D: both providers are now fully wired (connect/status/test/
// disconnect), same shape for each; the OAuth callback for either one
// redirects the full browser back here with ?outlook=... or ?gmail=...
// (see outlook-integration.controller.ts / gmail-integration.controller.ts).

const STATUS_LABEL: Record<EmailIntegrationStatusValue, string> = {
  not_connected: 'Not connected',
  connected: 'Connected',
  connection_expired: 'Connection expired',
  authorization_required: 'Authorization required',
  error: 'Error',
};

const STATUS_TONE: Record<EmailIntegrationStatusValue, StatusTone> = {
  not_connected: 'neutral',
  connected: 'success',
  connection_expired: 'warning',
  authorization_required: 'warning',
  error: 'danger',
};

function ProviderCard({
  name, status, isLoading, onConnect, onTest, onDisconnect, testPending, disconnectPending, connectPending, testResult, testError,
}: {
  name: string;
  status: EmailIntegrationStatus | undefined;
  isLoading: boolean;
  onConnect: () => void;
  onTest: () => void;
  onDisconnect: () => void;
  testPending: boolean;
  disconnectPending: boolean;
  connectPending: boolean;
  testResult?: { ok: boolean; error?: string };
  testError?: unknown;
}) {
  const value = status?.status ?? 'not_connected';
  const connected = value !== 'not_connected';

  return (
    <div className="rounded-lg border border-base-700/60 bg-base-900/40 p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-ink-100">{name}</h3>
        {!isLoading && <StatusBadge tone={STATUS_TONE[value]} label={STATUS_LABEL[value]} />}
      </div>

      {isLoading && <p className="text-sm text-ink-500">Loading…</p>}

      {!isLoading && connected && status?.connectedEmail && (
        <p className="text-sm text-ink-300">
          Connected account: <span className="font-mono text-ink-100">{status.connectedEmail}</span>
        </p>
      )}

      {!isLoading && status?.lastErrorMessage && (
        <p className="field-error">{status.lastErrorMessage}</p>
      )}

      {!isLoading && (
        <div className="flex flex-wrap gap-2">
          {!connected && (
            <button onClick={onConnect} disabled={connectPending} className="btn-primary ">
              {connectPending ? 'Connecting…' : `Connect ${name}`}
            </button>
          )}
          {connected && (
            <button onClick={onTest} disabled={testPending} className="btn-secondary ">
              {testPending ? 'Testing…' : 'Test connection'}
            </button>
          )}
          {connected && (
            <button onClick={onDisconnect} disabled={disconnectPending} className="btn-ghost text-danger">
              {disconnectPending ? 'Disconnecting…' : 'Disconnect'}
            </button>
          )}
        </div>
      )}

      {testResult && (
        <p className={testResult.ok ? 'text-xs text-ok' : 'field-error'}>
          {testResult.ok ? 'Connection OK.' : (testResult.error ?? 'Connection failed.')}
        </p>
      )}
      {testError !== undefined && <p className="field-error">{apiErrorMessage(testError)}</p>}
    </div>
  );
}

const MAILBOX_STATUS: Record<'connected' | 'authorization_required' | 'error', { label: string; tone: StatusTone }> = {
  connected: { label: 'Connected', tone: 'success' },
  authorization_required: { label: 'Reconnect needed', tone: 'warning' },
  error: { label: 'Error', tone: 'danger' },
};

/** The one place to connect, review and disconnect mailboxes (Microsoft 365, Gmail, Outlook.com or any IMAP). Reading and sending happens in Mail. */
function MailboxesSection() {
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const status = useQuery({ queryKey: mailKeys.status(), queryFn: getMailStatus, retry: false, staleTime: 5 * 60_000 });
  const accounts = useQuery({ queryKey: mailKeys.accounts(), queryFn: listMailAccounts, enabled: status.data?.enabled === true });
  const remove = useMutation({
    mutationFn: removeMailAccount,
    onSuccess: () => { setNotice('Mailbox disconnected and its saved credentials deleted.'); void qc.invalidateQueries({ queryKey: mailKeys.accounts() }); },
  });
  if (status.isLoading || status.data?.enabled !== true) return null;
  const list = accounts.data ?? [];

  return (
    <SettingsSection
      title="Your mailboxes"
      description="Connect Microsoft 365, Gmail, Outlook.com or any IMAP mailbox, as many as you need. Only you can see your mailboxes, including administrators. Gmail uses a Google app password."
      footer={
        <>
          {list.length > 0 && <Link to="/mail" className="btn-secondary">Open Mail</Link>}
          <button type="button" className="btn-primary" onClick={() => setAdding(true)}>Add mailbox</button>
        </>
      }
    >
      {notice && <Alert tone="success" title="Done">{notice}</Alert>}
      {remove.isError && <p className="field-error">{apiErrorMessage(remove.error)}</p>}
      {accounts.isLoading && <p className="text-sm text-ink-500">Loading…</p>}
      {!accounts.isLoading && list.length === 0 && <p className="text-sm text-ink-300">No mailbox connected yet.</p>}
      {list.length > 0 && (
        <ul className="divide-y divide-base-700/60 rounded-lg border border-base-700/60">
          {list.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
              <span className="text-sm font-mono text-ink-100 break-all min-w-0">{a.email}</span>
              <span className="flex items-center gap-2 shrink-0">
                <StatusBadge tone={MAILBOX_STATUS[a.status].tone} label={MAILBOX_STATUS[a.status].label} />
                <button type="button" className="btn-ghost text-danger" disabled={remove.isPending} onClick={() => remove.mutate(a.id)}>Disconnect</button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <AddAccountModal open={adding} onClose={() => setAdding(false)} onAdded={() => { setAdding(false); setNotice('Mailbox connected.'); void qc.invalidateQueries({ queryKey: mailKeys.accounts() }); }} />
    </SettingsSection>
  );
}

type ProviderKey = 'outlook' | 'gmail';
const PROVIDER_DISPLAY_NAME: Record<ProviderKey, string> = { outlook: 'Outlook', gmail: 'Gmail' };
const PROVIDER_CONSENT_OWNER: Record<ProviderKey, string> = { outlook: 'Microsoft', gmail: 'Google' };

export default function EmailSettingsPage() {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [redirectOutcome, setRedirectOutcome] = useState<{ provider: ProviderKey; outcome: string } | null>(null);

  const outlookStatusQuery = useQuery({ queryKey: emailKeys.integrationStatus('outlook'), queryFn: getOutlookStatus });
  const gmailStatusQuery = useQuery({ queryKey: emailKeys.integrationStatus('gmail'), queryFn: getGmailStatus });

  // Read once on mount (a real page load from the OAuth callback redirect,
  // not an API response) and strip the param so a refresh doesn't re-show it.
  useEffect(() => {
    const providers: ProviderKey[] = ['outlook', 'gmail'];
    const matched = providers.find((p) => searchParams.get(p));
    if (matched) {
      setRedirectOutcome({ provider: matched, outcome: searchParams.get(matched)! });
      queryClient.invalidateQueries({ queryKey: emailKeys.integrationStatus(matched) });
      const next = new URLSearchParams(searchParams);
      next.delete(matched);
      setSearchParams(next, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const connectOutlookMutation = useMutation({
    mutationFn: async () => {
      const { url } = await getOutlookAuthorizeUrl();
      window.location.href = url; // full browser redirect: OAuth consent cannot happen inside an XHR
    },
  });
  const testOutlookMutation = useMutation({
    mutationFn: testOutlookConnection,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: emailKeys.integrationStatus('outlook') }),
  });
  const disconnectOutlookMutation = useMutation({
    mutationFn: disconnectOutlook,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: emailKeys.integrationStatus('outlook') }),
  });

  const connectGmailMutation = useMutation({
    mutationFn: async () => {
      const { url } = await getGmailAuthorizeUrl();
      window.location.href = url;
    },
  });
  const testGmailMutation = useMutation({
    mutationFn: testGmailConnection,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: emailKeys.integrationStatus('gmail') }),
  });
  const disconnectGmailMutation = useMutation({
    mutationFn: disconnectGmail,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: emailKeys.integrationStatus('gmail') }),
  });

  return (
    <>
      <PageHeader
        eyebrow="Account settings"
        title="Email integration"
        actions={<HelpLink slug="connecting-outlook" label="How email integration works" />}
      />
      <SettingsLayout
        intro={<div className="space-y-4">
        <p>
          Connect your own Outlook or Gmail mailbox to send project-related email (RFIs, issues, submittals) from
          your own address, with every message recorded against the right project. We never see or store your
          email password, and access/refresh tokens are encrypted at rest and never sent to this page.
        </p>

        {redirectOutcome?.outcome === 'connected' && (
          <Alert tone="success" title={`${PROVIDER_DISPLAY_NAME[redirectOutcome.provider]} connected`}>
            Your {PROVIDER_DISPLAY_NAME[redirectOutcome.provider]} account is now connected.
          </Alert>
        )}
        {redirectOutcome?.outcome === 'declined' && (
          <Alert tone="warning" title="Connection cancelled">
            You declined the {PROVIDER_CONSENT_OWNER[redirectOutcome.provider]} consent request, so {PROVIDER_DISPLAY_NAME[redirectOutcome.provider]} was not connected.
          </Alert>
        )}
        {redirectOutcome?.outcome === 'failed' && (
          <Alert tone="danger" title="Connection failed">
            Something went wrong connecting {PROVIDER_DISPLAY_NAME[redirectOutcome.provider]}. Please try again.
          </Alert>
        )}
        </div>}
      >
        <MailboxesSection />

        <SettingsSection
          title="Project email (send-only)"
          description="Older connections that only send project emails, such as RFIs, issues and submittals, from your own Outlook or Gmail address."
        >
        <details className="space-y-4">
          <summary className="cursor-pointer text-sm text-ink-300">Show the Outlook and Gmail connections</summary>
        <ProviderCard
          name="Microsoft Outlook"
          status={outlookStatusQuery.data}
          isLoading={outlookStatusQuery.isLoading}
          onConnect={() => connectOutlookMutation.mutate()}
          onTest={() => testOutlookMutation.mutate()}
          onDisconnect={() => disconnectOutlookMutation.mutate()}
          connectPending={connectOutlookMutation.isPending}
          testPending={testOutlookMutation.isPending}
          disconnectPending={disconnectOutlookMutation.isPending}
          testResult={testOutlookMutation.data}
          testError={testOutlookMutation.isError ? testOutlookMutation.error : undefined}
        />

        <ProviderCard
          name="Google Gmail"
          status={gmailStatusQuery.data}
          isLoading={gmailStatusQuery.isLoading}
          onConnect={() => connectGmailMutation.mutate()}
          onTest={() => testGmailMutation.mutate()}
          onDisconnect={() => disconnectGmailMutation.mutate()}
          connectPending={connectGmailMutation.isPending}
          testPending={testGmailMutation.isPending}
          disconnectPending={disconnectGmailMutation.isPending}
          testResult={testGmailMutation.data}
          testError={testGmailMutation.isError ? testGmailMutation.error : undefined}
        />
        </details>
        </SettingsSection>
      </SettingsLayout>
    </>
  );
}
