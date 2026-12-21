import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Modal } from '../ui/Modal';
import { Alert } from '../ui/Alert';
import { apiErrorMessage } from '../../lib/api/client';
import { saveMailDraft, sendMail, type MailAddress, type MailMessageDetail, type ReplyMode } from '../../lib/api/mail.api';

export interface ComposeSeed { mode: ReplyMode | 'new'; original?: MailMessageDetail; ownEmail: string }

const splitAddresses = (v: string) => v.split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean);
const fmt = (a: MailAddress) => a.address;
const dedupe = (l: string[], own: string) => [...new Set(l.map((x) => x.toLowerCase()))].filter((x) => x !== own.toLowerCase());

function seedFields(seed: ComposeSeed) {
  const o = seed.original;
  if (!o || seed.mode === 'new') return { to: '', cc: '', subject: '', body: '' };
  const sender = o.from ? [fmt(o.from)] : [];
  const when = new Date(o.receivedAt).toLocaleString();
  const quote = `\n\n\nOn ${when}, ${o.from?.name ?? o.from?.address ?? 'sender'} wrote:\n` + (o.bodyText ?? o.bodyHtml?.replace(/<[^>]+>/g, '') ?? '').split('\n').map((l) => `> ${l}`).join('\n');
  if (seed.mode === 'forward') {
    return { to: '', cc: '', subject: /^fwd?:/i.test(o.subject) ? o.subject : `Fwd: ${o.subject}`, body: `\n\n---------- Forwarded message ----------\nFrom: ${o.from?.address ?? ''}\nDate: ${when}\nSubject: ${o.subject}\n\n${o.bodyText ?? ''}` };
  }
  const subject = /^re:/i.test(o.subject) ? o.subject : `Re: ${o.subject}`;
  if (seed.mode === 'replyAll') {
    return { to: dedupe(sender, seed.ownEmail).join(', '), cc: dedupe([...o.to, ...o.cc].map(fmt), seed.ownEmail).filter((x) => !sender.map((s) => s.toLowerCase()).includes(x)).join(', '), subject, body: quote };
  }
  return { to: sender.join(', '), cc: '', subject, body: quote };
}

export function ComposeModal({ accountId, seed, onClose, onDone }: { accountId: string; seed: ComposeSeed | null; onClose: () => void; onDone: (msg: string) => void }) {
  const [to, setTo] = useState(''); const [cc, setCc] = useState(''); const [bcc, setBcc] = useState('');
  const [subject, setSubject] = useState(''); const [body, setBody] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [showCc, setShowCc] = useState(false);

  useEffect(() => {
    if (!seed) return;
    const f = seedFields(seed);
    setTo(f.to); setCc(f.cc); setBcc(''); setSubject(f.subject); setBody(f.body); setFiles([]); setShowCc(!!f.cc);
  }, [seed]);

  const payload = () => ({
    to: splitAddresses(to), cc: splitAddresses(cc), bcc: splitAddresses(bcc), subject, bodyText: body,
    inReplyTo: seed?.original && seed.mode !== 'new' ? { messageId: seed.original.id, mode: seed.mode as ReplyMode } : undefined,
  });
  const total = files.reduce((n, f) => n + f.size, 0);
  const tooBig = total > 20 * 1024 * 1024 || files.some((f) => f.size > 10 * 1024 * 1024);

  const send = useMutation({ mutationFn: () => sendMail(accountId, payload(), files), onSuccess: () => onDone('Message sent.') });
  const draft = useMutation({ mutationFn: () => saveMailDraft(accountId, payload(), files), onSuccess: () => onDone('Draft saved.') });
  const err = send.error ?? draft.error;
  const busy = send.isPending || draft.isPending;
  const title = seed?.mode === 'forward' ? 'Forward' : seed?.mode === 'reply' ? 'Reply' : seed?.mode === 'replyAll' ? 'Reply all' : 'New message';

  return (
    <Modal open={!!seed} onClose={onClose} title={title} wide>
      <div className="p-4 sm:p-6 space-y-4 overflow-y-auto">
        {err ? <Alert tone="danger">{apiErrorMessage(err)}</Alert> : null}
        <div>
          <label className="field-label" htmlFor="mc-to">To</label>
          <input id="mc-to" className="field-input" value={to} onChange={(e) => setTo(e.target.value)} placeholder="name@company.com, other@company.com" autoComplete="off" />
          {!showCc && <button type="button" className="text-xs text-ink-500 hover:text-ink-100 mt-2" onClick={() => setShowCc(true)}>Add Cc / Bcc</button>}
        </div>
        {showCc && (
          <div className="grid sm:grid-cols-2 gap-4">
            <div><label className="field-label" htmlFor="mc-cc">Cc</label><input id="mc-cc" className="field-input" value={cc} onChange={(e) => setCc(e.target.value)} /></div>
            <div><label className="field-label" htmlFor="mc-bcc">Bcc</label><input id="mc-bcc" className="field-input" value={bcc} onChange={(e) => setBcc(e.target.value)} /></div>
          </div>
        )}
        <div><label className="field-label" htmlFor="mc-subject">Subject</label><input id="mc-subject" className="field-input" value={subject} maxLength={255} onChange={(e) => setSubject(e.target.value.replace(/[\r\n]/g, ' '))} /></div>
        <div><label className="field-label" htmlFor="mc-body">Message</label><textarea id="mc-body" className="field-input min-h-[220px] font-sans" value={body} onChange={(e) => setBody(e.target.value)} /></div>
        <div>
          <label className="field-label" htmlFor="mc-files">Attachments (up to 10 MB each, 20 MB total)</label>
          <input id="mc-files" type="file" multiple className="text-sm text-ink-300" onChange={(e) => setFiles(Array.from(e.target.files ?? []))} />
          {tooBig && <p className="field-error">Attachments are too large.</p>}
        </div>
        <div className="flex flex-wrap gap-2 justify-end pt-2">
          <button type="button" className="btn-ghost" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn-secondary" onClick={() => draft.mutate()} disabled={busy || tooBig}>Save draft</button>
          <button type="button" className="btn-primary" onClick={() => send.mutate()} disabled={busy || tooBig || splitAddresses(to + ' ' + cc + ' ' + bcc).length === 0}>{send.isPending ? 'Sending…' : 'Send'}</button>
        </div>
      </div>
    </Modal>
  );
}
