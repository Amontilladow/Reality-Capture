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
      <div role="status" className="ps-notice">
        <p className="ps-h3">Thank you, your message is on its way.</p>
        <p className="ps-small pt-2">I will reply to the email address you gave.</p>
      </div>
    );
  }

  const busy = status.kind === 'sending';
  return (
    <div className="grid gap-12 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] lg:gap-16">
      <form onSubmit={submit} className="space-y-8" aria-label="Send a message" noValidate={false}>
        <div className="grid gap-8 sm:grid-cols-2">
          <div className="ps-field">
            <label htmlFor="pc-name">Your name</label>
            <input id="pc-name" name="name" required minLength={2} maxLength={120} autoComplete="name" className="ps-input" />
          </div>
          <div className="ps-field">
            <label htmlFor="pc-email">Your email</label>
            <input id="pc-email" name="email" type="email" required maxLength={254} autoComplete="email" className="ps-input" />
          </div>
        </div>
        <div className="ps-field">
          <label htmlFor="pc-company">Company (optional)</label>
          <input id="pc-company" name="company" maxLength={160} autoComplete="organization" className="ps-input" />
        </div>
        <div className="ps-field">
          <label htmlFor="pc-message">Message</label>
          <textarea id="pc-message" name="message" required minLength={5} maxLength={4000} rows={6} className="ps-input" />
        </div>
        {/* Trap for bots: hidden from people and from screen readers. */}
        <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
          <label htmlFor="pc-website">Website</label>
          <input id="pc-website" name="website" tabIndex={-1} autoComplete="off" />
        </div>
        {status.kind === 'error' && <p role="alert" className="ps-error ps-small">{status.text}</p>}
        <div className="flex flex-wrap items-center gap-4">
          <button type="submit" className="ps-btn" disabled={!send || busy}>{busy ? 'Sending…' : 'Send message'}</button>
          {!send && <p className="ps-small ps-muted">Owner preview: the form sends on the live site.</p>}
        </div>
      </form>
      {linkedinUrl && (
        <aside className="space-y-4 border-t border-[color:var(--line)] pt-8 lg:border-l lg:border-t-0 lg:pl-12 lg:pt-0">
          <p className="ps-bracket">linkedin</p>
          <h2 className="ps-h3">Prefer LinkedIn?</h2>
          <p className="ps-small">You can also message me there.</p>
          <a href={linkedinUrl} target="_blank" rel="noopener noreferrer" className="ps-btn ps-btn-line">Message me on LinkedIn</a>
        </aside>
      )}
    </div>
  );
}
