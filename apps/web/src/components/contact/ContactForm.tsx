import { useRef, useState, type FormEvent, type InputHTMLAttributes } from 'react';
import { apiErrorMessage } from '../../lib/api/client';
import { CONTACT_EMAILS, sendContactRequest, type ContactPrefill } from '../../lib/api/contact.api';

// "Contact us": landing page section (#contact) and the in-app Contact &
// support page. Submissions go to POST /contact, which emails mail@m4os.com
// with Reply-To set to the sender. Nothing is stored.

export function ContactEmails() {
  return (
    <ul className="grid gap-4">
      {CONTACT_EMAILS.map((c) => (
        <li key={c.address}>
          <a href={`mailto:${c.address}`} className="panel panel-interactive flex items-center gap-4 p-4 hover:border-signal/40">
            <span aria-hidden className="grid place-items-center h-10 w-10 shrink-0 rounded-full bg-signal/15 text-signal">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m4 7 8 6 8-6" /></svg>
            </span>
            <span className="min-w-0">
              <span className="block text-base text-ink-100">{c.address}</span>
              <span className="block text-xs text-ink-400">{c.purpose}</span>
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}

export function ContactForm({ prefill, source }: { prefill?: ContactPrefill; source: 'landing' | 'app' }) {
  const shownAt = useRef(Date.now());
  const [sameAsPhone, setSameAsPhone] = useState(true);
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const get = (k: string) => String(f.get(k) ?? '').trim();
    setStatus('sending');
    setError(null);
    try {
      await sendContactRequest({
        name: get('name'),
        company: get('company'),
        email: get('email'),
        phone: get('phone'),
        ...(sameAsPhone || !get('whatsapp') ? {} : { whatsapp: get('whatsapp') }),
        question: get('question'),
        source,
        ...(get('website') ? { website: get('website') } : {}),
        elapsedMs: Date.now() - shownAt.current,
      });
      setStatus('sent');
    } catch (err) {
      setStatus('idle');
      setError(apiErrorMessage(err));
    }
  }

  if (status === 'sent') {
    return (
      <div role="status" className="panel p-6 sm:p-8 grid gap-2 content-center">
        <p className="text-base text-ink-100">Thank you, your message has been sent.</p>
        <p className="text-sm text-ink-300">The M4OS team will reply within one working day.</p>
      </div>
    );
  }

  return (
    <form className="grid gap-4 sm:grid-cols-2" onSubmit={onSubmit} noValidate={false}>
      <Field label="Full name" name="name" required minLength={2} maxLength={120} defaultValue={prefill?.name} autoComplete="name" />
      <Field label="Company name" name="company" required minLength={2} maxLength={160} defaultValue={prefill?.company} autoComplete="organization" />
      <Field label="Email" name="email" type="email" required maxLength={254} defaultValue={prefill?.email} autoComplete="email" className="sm:col-span-2" />
      <Field label="Contact number" name="phone" type="tel" required pattern="[+()\d][\d\s().+\-]{5,24}" placeholder="+971 50 123 4567" autoComplete="tel" />
      <div>
        <label htmlFor="contact-whatsapp" className="field-label">WhatsApp number</label>
        <input id="contact-whatsapp" name="whatsapp" className="field-input" type="tel" pattern="[+()\d][\d\s().+\-]{5,24}" placeholder="+971 50 123 4567" disabled={sameAsPhone} />
        <label className="mt-2 flex items-center gap-2 text-xs text-ink-300">
          <input type="checkbox" checked={sameAsPhone} onChange={(e) => setSameAsPhone(e.target.checked)} className="h-4 w-4 accent-signal" />
          Same as contact number
        </label>
      </div>
      <div className="sm:col-span-2">
        <label htmlFor="contact-question" className="field-label">Your question <span className="text-signal">*</span></label>
        <textarea id="contact-question" name="question" required minLength={5} maxLength={4000} className="field-input min-h-32 py-2" rows={5} placeholder="Tell us about your project and what you would like to know." />
      </div>
      {/* Spam trap: hidden from people and screen readers; bots fill it in. */}
      <div aria-hidden="true" className="sr-only">
        <label>Website<input name="website" type="text" tabIndex={-1} autoComplete="off" /></label>
      </div>
      {error && <p role="alert" className="sm:col-span-2 text-sm text-signal">{error}</p>}
      <div className="sm:col-span-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <p className="text-xs text-ink-400">We reply within one working day. Your details are used only to answer this request.</p>
        <button type="submit" disabled={status === 'sending'} className="btn-primary !h-12 !px-8">
          {status === 'sending' ? 'Sending…' : 'Send message'}
        </button>
      </div>
    </form>
  );
}

function Field({ label, name, required, className = '', ...rest }: { label: string; name: string; className?: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = `contact-${name}`;
  return (
    <div className={className}>
      <label htmlFor={id} className="field-label">{label} {required && <span className="text-signal">*</span>}</label>
      <input id={id} name={name} required={required} className="field-input" {...rest} />
    </div>
  );
}

// Landing page section (anchor #contact).
export function ContactSection() {
  return (
    <section id="contact" aria-labelledby="contact-h" className="panel p-6 sm:p-8 grid gap-8 lg:grid-cols-5 scroll-mt-6">
      <div className="lg:col-span-2">
        <p className="text-xs uppercase tracking-widest text-signal">Contact us</p>
        <h2 id="contact-h" className="text-3xl font-light tracking-tight mt-2">Talk to the M4OS team</h2>
        <p className="text-sm text-ink-300 leading-relaxed mt-4 max-w-md">Ask about the platform, pricing or a demo for your company. Email us directly or send the form and we will reply by email, phone or WhatsApp.</p>
        <div className="mt-6"><ContactEmails /></div>
      </div>
      <div className="lg:col-span-3"><ContactForm source="landing" /></div>
    </section>
  );
}

// In-app page body (signed-in users).
export function ContactSupportBody({ prefill }: { prefill?: ContactPrefill }) {
  return (
    <div className="p-4 sm:p-6 grid gap-6 lg:grid-cols-3 max-w-6xl">
      <div className="grid gap-6 content-start">
        <ContactEmails />
        <div className="panel p-4 text-xs text-ink-300 leading-relaxed">Your name and email are filled from your account. Replies come to your email, or by phone or WhatsApp if you prefer.</div>
      </div>
      <div className="panel p-6 lg:col-span-2"><ContactForm source="app" prefill={prefill} /></div>
    </div>
  );
}
