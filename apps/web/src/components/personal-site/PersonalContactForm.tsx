import { useRef, useState, type FormEvent } from 'react';

// The message form on the personal site's Contact page (owner's ask, 30 Dec 2026). It posts to the M4OS server,
// which emails the owner; no address is shown here. A hidden trap field and the time since the form appeared go
// with each message, so the server can drop bot sends. Without `send` (the owner's preview) the form is shown but
// cannot be sent.

export interface PersonalMessage { name: string; email: string; company: string; message: string; website: string; elapsedMs: number }
export type SendPersonalMessage = (m: PersonalMessage) => Promise<void>;

type Status = { kind: 'idle' } | { kind: 'sending' } | { kind: 'sent' } | { kind: 'error'; text: string };

export function PersonalContactForm({ send, linkedinUrl }: { send?: SendPersonalMessage; linkedinUrl?: string }) {
  const shownAt = useRef(Date.now());
  const [status, setStatus] = useState<Status>({ kind: 'idle' });

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!send) return;
    const f = new FormData(e.currentTarget);
    const get = (k: string) => String(f.get(k) ?? '').trim();
    setStatus({ kind: 'sending' });
    try {
      await send({ name: get('name'), email: get('email'), company: get('company'), message: get('message'), website: get('website'), elapsedMs: Date.now() - shownAt.current });
      setStatus({ kind: 'sent' });
    } catch (err) {
      setStatus({ kind: 'error', text: err instanceof Error && err.message ? err.message : 'Your message could not be sent right now. Please try again later, or message me on LinkedIn.' });
    }
  };

  if (status.kind === 'sent') {
    return (
      <div role="status" className="rounded-lg border border-ok/40 bg-ok/10 p-6">
        <p className="text-base font-semibold text-ink-100">Thank you, your message is on its way.</p>
        <p className="pt-2 text-sm text-ink-300">I will reply to the email address you gave.</p>
      </div>
    );
  }

  const busy = status.kind === 'sending';
  return (
    <div className="grid gap-10 lg:grid-cols-[1.6fr_1fr]">
      <form onSubmit={submit} className="space-y-4" aria-label="Send a message" noValidate={false}>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="pc-name" className="field-label">Your name</label>
            <input id="pc-name" name="name" required minLength={2} maxLength={120} autoComplete="name" className="field-input" />
          </div>
          <div>
            <label htmlFor="pc-email" className="field-label">Your email</label>
            <input id="pc-email" name="email" type="email" required maxLength={254} autoComplete="email" className="field-input" />
          </div>
        </div>
        <div>
          <label htmlFor="pc-company" className="field-label">Company (optional)</label>
          <input id="pc-company" name="company" maxLength={160} autoComplete="organization" className="field-input" />
        </div>
        <div>
          <label htmlFor="pc-message" className="field-label">Message</label>
          <textarea id="pc-message" name="message" required minLength={5} maxLength={4000} rows={6} className="field-input" />
        </div>
        {/* Trap for bots: hidden from people and from screen readers. */}
        <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
          <label htmlFor="pc-website">Website</label>
          <input id="pc-website" name="website" tabIndex={-1} autoComplete="off" />
        </div>
        {status.kind === 'error' && <p role="alert" className="text-sm text-danger">{status.text}</p>}
        <div className="flex flex-wrap items-center gap-4">
          <button type="submit" className="btn-primary" disabled={!send || busy}>{busy ? 'Sending…' : 'Send message'}</button>
          {!send && <p className="text-xs text-ink-500">Owner preview: the form sends on the live site.</p>}
        </div>
      </form>
      {linkedinUrl && (
        <aside className="space-y-4 border-t border-ink-100/10 pt-6 lg:border-l lg:border-t-0 lg:pl-10 lg:pt-0">
          <h2 className="text-base font-semibold text-ink-100">Prefer LinkedIn?</h2>
          <p className="text-sm text-ink-300">You can also message me there.</p>
          <a href={linkedinUrl} target="_blank" rel="noopener noreferrer" className="btn-secondary">Message me on LinkedIn</a>
        </aside>
      )}
    </div>
  );
}
