import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Modal } from '../ui/Modal';
import { Alert } from '../ui/Alert';
import { apiErrorMessage } from '../../lib/api/client';
import { IMAP_PRESETS, addImapAccount, getMicrosoftAuthorizeUrl } from '../../lib/api/mail.api';

type Kind = 'microsoft' | 'gmail' | 'outlook' | 'custom';

export function AddAccountModal({ open, onClose, onAdded }: { open: boolean; onClose: () => void; onAdded: () => void }) {
  const [kind, setKind] = useState<Kind>('microsoft');
  const [email, setEmail] = useState(''); const [password, setPassword] = useState('');
  const [imapHost, setImapHost] = useState(''); const [imapPort, setImapPort] = useState(993);
  const [smtpHost, setSmtpHost] = useState(''); const [smtpPort, setSmtpPort] = useState(465);

  const pick = (k: Kind) => {
    setKind(k);
    if (k !== 'microsoft') { const p = IMAP_PRESETS[k]; setImapHost(p.imapHost); setImapPort(p.imapPort); setSmtpHost(p.smtpHost); setSmtpPort(p.smtpPort); }
  };
  const ms = useMutation({ mutationFn: getMicrosoftAuthorizeUrl, onSuccess: (r) => { window.location.assign(r.url); } });
  const imap = useMutation({
    mutationFn: () => addImapAccount({ email: email.trim(), password, imapHost, imapPort, smtpHost, smtpPort }),
    onSuccess: () => { setPassword(''); onAdded(); },
  });
  const tabs: Array<[Kind, string]> = [['microsoft', 'Microsoft 365'], ['gmail', 'Gmail'], ['outlook', 'Outlook.com'], ['custom', 'Other']];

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
        ) : (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); imap.mutate(); }}>
            <p className="text-sm text-ink-300">{IMAP_PRESETS[kind].note}</p>
            {imap.error ? <Alert tone="danger">{apiErrorMessage(imap.error)}</Alert> : null}
            <div><label className="field-label" htmlFor="am-email">Email address</label><input id="am-email" type="email" required className="field-input" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" /></div>
            <div><label className="field-label" htmlFor="am-pass">App password</label><input id="am-pass" type="password" required className="field-input" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" /></div>
            {kind === 'custom' && (
              <div className="grid grid-cols-3 gap-4">
                <div className="col-span-2"><label className="field-label" htmlFor="am-ih">IMAP server</label><input id="am-ih" required className="field-input" value={imapHost} onChange={(e) => setImapHost(e.target.value)} placeholder="imap.example.com" /></div>
                <div><label className="field-label" htmlFor="am-ip">Port</label><select id="am-ip" className="field-input" value={imapPort} onChange={(e) => setImapPort(Number(e.target.value))}><option value={993}>993 (TLS)</option><option value={143}>143 (STARTTLS)</option></select></div>
                <div className="col-span-2"><label className="field-label" htmlFor="am-sh">SMTP server</label><input id="am-sh" required className="field-input" value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} placeholder="smtp.example.com" /></div>
                <div><label className="field-label" htmlFor="am-sp">Port</label><select id="am-sp" className="field-input" value={smtpPort} onChange={(e) => setSmtpPort(Number(e.target.value))}><option value={465}>465 (TLS)</option><option value={587}>587 (STARTTLS)</option></select></div>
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
