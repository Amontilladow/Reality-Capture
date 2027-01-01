import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Modal } from '../ui/Modal';
import { Alert } from '../ui/Alert';
import { apiErrorMessage } from '../../lib/api/client';
import { IMAP_PRESETS, addImapAccount, addOpenInboxAccount, getMailStatus, getMicrosoftAuthorizeUrl } from '../../lib/api/mail.api';
import { mailKeys } from '../../lib/query-keys';
import { Listbox } from '../ui/Listbox';

type Kind = 'microsoft' | 'gmail' | 'outlook' | 'custom' | 'openinbox';

export function AddAccountModal({ open, onClose, onAdded }: { open: boolean; onClose: () => void; onAdded: () => void }) {
  const [kind, setKind] = useState<Kind>('microsoft');
  const [email, setEmail] = useState(''); const [password, setPassword] = useState('');
  const [imapHost, setImapHost] = useState(''); const [imapPort, setImapPort] = useState(993);
  const [smtpHost, setSmtpHost] = useState(''); const [smtpPort, setSmtpPort] = useState(465);

  const [oiUrl, setOiUrl] = useState(''); const [oiKey, setOiKey] = useState('');
  // OpenInbox is offered only while the API has it switched on (OPENINBOX_ENABLED).
  const status = useQuery({ queryKey: mailKeys.status(), queryFn: getMailStatus, retry: false, staleTime: 5 * 60_000 });
  const pick = (k: Kind) => {
    setKind(k);
    if (k !== 'microsoft' && k !== 'openinbox') { const p = IMAP_PRESETS[k]; setImapHost(p.imapHost); setImapPort(p.imapPort); setSmtpHost(p.smtpHost); setSmtpPort(p.smtpPort); }
  };
  const ms = useMutation({ mutationFn: getMicrosoftAuthorizeUrl, onSuccess: (r) => { window.location.assign(r.url); } });
  const imap = useMutation({
    mutationFn: () => addImapAccount({ email: email.trim(), password, imapHost, imapPort, smtpHost, smtpPort }),
    onSuccess: () => { setPassword(''); onAdded(); },
  });
  const oi = useMutation({
    mutationFn: () => addOpenInboxAccount({ baseUrl: oiUrl.trim(), apiKey: oiKey.trim(), email: email.trim() || undefined }),
    onSuccess: () => { setOiKey(''); onAdded(); },
  });
  const tabs: Array<[Kind, string]> = [['microsoft', 'Microsoft 365'], ['gmail', 'Gmail'], ['outlook', 'Outlook.com'], ['custom', 'Other'], ...(status.data?.openInbox ? [['openinbox', 'OpenInbox'] as [Kind, string]] : [])];

  return (
    <Modal open={open} onClose={onClose} title="Add email account">
      <div className="p-4 sm:p-6 space-y-4 overflow-y-auto">
        <div className="flex flex-wrap gap-2" role="tablist">
          {tabs.map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => pick(k)} className={kind === k ? 'btn-primary' : 'btn-secondary'}>{label}</button>
          ))}
        </div>
        {kind === 'microsoft' ? (
          <div className="space-y-4">
            <p className="text-sm text-ink-300">You will sign in on Microsoft&rsquo;s own page and approve access to your mailbox. M4OS never sees your password. Your organisation may require an administrator to approve the app first.</p>
            {ms.error ? <Alert tone="danger">{apiErrorMessage(ms.error)}</Alert> : null}
            <button type="button" className="btn-primary" onClick={() => ms.mutate()} disabled={ms.isPending}>{ms.isPending ? 'Opening Microsoft…' : 'Continue with Microsoft'}</button>
          </div>
        ) : kind === 'openinbox' ? (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); oi.mutate(); }}>
            <p className="text-sm text-ink-300">Your company&rsquo;s own mail server. In OpenInbox, open Settings, API keys, and create a key with read, send and modify for your mailboxes.</p>
            {oi.error ? <Alert tone="danger">{apiErrorMessage(oi.error)}</Alert> : null}
            <div><label className="field-label" htmlFor="am-oi-url">OpenInbox address</label><input id="am-oi-url" required className="field-input" placeholder="https://mail.m4os.com" value={oiUrl} onChange={(e) => setOiUrl(e.target.value)} inputMode="url" autoComplete="off" /></div>
            <div><label className="field-label" htmlFor="am-oi-key">API key</label><input id="am-oi-key" type="password" required className="field-input" placeholder="oik_…" value={oiKey} onChange={(e) => setOiKey(e.target.value)} autoComplete="new-password" /></div>
            <div><label className="field-label" htmlFor="am-oi-email">Send from (optional)</label><input id="am-oi-email" type="email" className="field-input" placeholder="you@m4os.com" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" /></div>
            <p className="text-xs text-ink-500">The key is checked with OpenInbox, then encrypted on the server and never shown again. Only you can see this mailbox.</p>
            <button type="submit" className="btn-primary" disabled={oi.isPending}>{oi.isPending ? 'Checking…' : 'Connect account'}</button>
          </form>
        ) : (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); imap.mutate(); }}>
            <p className="text-sm text-ink-300">{IMAP_PRESETS[kind as 'gmail' | 'outlook' | 'custom'].note}</p>
            {imap.error ? <Alert tone="danger">{apiErrorMessage(imap.error)}</Alert> : null}
            <div><label className="field-label" htmlFor="am-email">Email address</label><input id="am-email" type="email" required className="field-input" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" /></div>
            <div><label className="field-label" htmlFor="am-pass">App password</label><input id="am-pass" type="password" required className="field-input" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" /></div>
            {kind === 'custom' && (
              <div className="grid grid-cols-3 gap-4">
                <div className="col-span-2"><label className="field-label" htmlFor="am-ih">IMAP server</label><input id="am-ih" required className="field-input" value={imapHost} onChange={(e) => setImapHost(e.target.value)} placeholder="imap.example.com" /></div>
                <div><label className="field-label" htmlFor="am-ip">Port</label><Listbox id="am-ip" className="field-input" value={imapPort} onChange={(e) => setImapPort(Number(e.target.value))}><option value={993}>993 (TLS)</option><option value={143}>143 (STARTTLS)</option></Listbox></div>
                <div className="col-span-2"><label className="field-label" htmlFor="am-sh">SMTP server</label><input id="am-sh" required className="field-input" value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} placeholder="smtp.example.com" /></div>
                <div><label className="field-label" htmlFor="am-sp">Port</label><Listbox id="am-sp" className="field-input" value={smtpPort} onChange={(e) => setSmtpPort(Number(e.target.value))}><option value={465}>465 (TLS)</option><option value={587}>587 (STARTTLS)</option></Listbox></div>
              </div>
            )}
            <p className="text-xs text-ink-500">The password is encrypted on the server and is never shown again. Connections use TLS only.</p>
            <button type="submit" className="btn-primary" disabled={imap.isPending}>{imap.isPending ? 'Checking…' : 'Connect account'}</button>
          </form>
        )}
      </div>
    </Modal>
  );
}
