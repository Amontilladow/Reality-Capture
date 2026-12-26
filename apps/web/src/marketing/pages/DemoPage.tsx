import { useRef, useState, type FormEvent, type InputHTMLAttributes } from 'react';
import { Link } from 'react-router-dom';
import { MarketingLayout } from '../MarketingLayout';
import { usePageMeta } from '../usePageMeta';
import { MARKETING_PAGES } from '../page-registry';
import { DemoRequestError, sendDemoRequest } from '../../lib/api/public-site.api';

const PAGE = MARKETING_PAGES.find((p) => p.path === '/demo')!;

// "Book a demo", shaped like the demo pages of Procore, Autodesk Construction Cloud and Fieldwire: a short form
// (name, work email, company required; the rest optional), what the demo covers and what happens next beside it.
// The request is stored in M4OS and the M4OS team is told in the app. No email is sent from the form.

const INTERESTS: { value: string; label: string }[] = [
  { value: 'site_drawings', label: 'Site drawings' },
  { value: 'documents', label: 'Documents and submittals' },
  { value: 'issues_rfis', label: 'Issues, snags and RFIs' },
  { value: 'qaqc', label: 'QA/QC inspections' },
  { value: 'bim', label: 'BIM coordination' },
  { value: 'reality_capture', label: 'Reality Capture (360°)' },
  { value: 'progress_reports', label: 'Progress reports' },
  { value: 'api', label: 'API and integrations' },
];
const SIZES = ['1-10', '11-50', '51-200', '201-1000', '1000+'];
const COUNTRIES = ['United Arab Emirates', 'Saudi Arabia', 'Qatar', 'Kuwait', 'Oman', 'Bahrain', 'Egypt', 'Jordan', 'United Kingdom', 'Other'];

const COVERS = [
  'Site drawings: register, revisions, status stamps and approved copies for the site team',
  'Issues, snags and RFIs pinned to drawings, with who owes what and by when',
  'QA/QC inspections and progress reports for management',
  'BIM models in the browser and 360° Reality Capture tied to building, level and room',
];
const NEXT = [
  'The M4OS team reads your request and contacts you to agree a time.',
  'A live online walkthrough, on a project set up like yours.',
  'If M4OS fits, the team explains how your company gets its own space and signup code.',
];

function Field({ label, name, required, hint, className = '', ...rest }: { label: string; name: string; hint?: string; className?: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = `demo-${name}`;
  return (
    <div className={className}>
      <label htmlFor={id} className="field-label">{label} {required ? <span className="text-danger">*</span> : <span className="text-ink-500 font-normal">(optional)</span>}</label>
      <input id={id} name={name} required={required} className="field-input" aria-describedby={hint ? `${id}-hint` : undefined} {...rest} />
      {hint && <p id={`${id}-hint`} className="mt-2 text-xs text-ink-500">{hint}</p>}
    </div>
  );
}

function Check() {
  return (
    <svg viewBox="0 0 24 24" className="w-5 h-5 shrink-0 text-ok mt-0" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
  );
}

export function DemoForm() {
  const shownAt = useRef(Date.now());
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [interests, setInterests] = useState<string[]>([]);
  const errorRef = useRef<HTMLParagraphElement>(null);

  const toggle = (v: string) => setInterests((cur) => (cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v]));

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const get = (k: string) => String(f.get(k) ?? '').trim();
    setStatus('sending');
    setError(null);
    try {
      await sendDemoRequest({
        name: get('name'),
        email: get('email'),
        company: get('company'),
        jobTitle: get('jobTitle') || undefined,
        companySize: get('companySize') || undefined,
        country: get('country') || undefined,
        phone: get('phone') || undefined,
        interests,
        preferredTime: get('preferredTime') || undefined,
        message: get('message') || undefined,
        ...(get('website') ? { website: get('website') } : {}),
        elapsedMs: Date.now() - shownAt.current,
      });
      setStatus('sent');
    } catch (err) {
      setStatus('idle');
      setError(err instanceof DemoRequestError ? err.message : 'Your request could not be sent. Please try again.');
      requestAnimationFrame(() => errorRef.current?.focus());
    }
  }

  if (status === 'sent') {
    return (
      <div role="status" className="grid gap-4 content-center min-h-[20rem] text-center justify-items-center">
        <span aria-hidden="true" className="grid place-items-center w-14 h-14 rounded-full bg-ok text-base-950">
          <svg viewBox="0 0 24 24" className="w-7 h-7" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
        </span>
        <p className="text-2xl font-bold text-ink-100">Thank you, your request has been received</p>
        <p className="text-sm text-ink-300 max-w-md">The M4OS team will contact you to agree a time for your demo. While you wait, you can read how the <Link to="/product" className="underline hover:text-ink-100">platform works</Link>.</p>
      </div>
    );
  }

  return (
    <form className="grid gap-4 sm:grid-cols-2" onSubmit={onSubmit} aria-describedby="demo-required-note">
      <p id="demo-required-note" className="sm:col-span-2 text-xs text-ink-500">Fields marked <span className="text-danger">*</span> are required.</p>
      <Field label="Full name" name="name" required minLength={2} maxLength={120} autoComplete="name" />
      <Field label="Work email" name="email" type="email" required maxLength={254} autoComplete="email" inputMode="email" />
      <Field label="Company" name="company" required minLength={2} maxLength={160} autoComplete="organization" />
      <Field label="Job title" name="jobTitle" maxLength={120} autoComplete="organization-title" placeholder="e.g. Project Manager" />
      <div>
        <label htmlFor="demo-companySize" className="field-label">Company size <span className="text-ink-500 font-normal">(optional)</span></label>
        <select id="demo-companySize" name="companySize" className="field-input" defaultValue="">
          <option value="">Choose…</option>
          {SIZES.map((s) => <option key={s} value={s}>{s} people</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="demo-country" className="field-label">Country <span className="text-ink-500 font-normal">(optional)</span></label>
        <select id="demo-country" name="country" className="field-input" defaultValue="" autoComplete="country-name">
          <option value="">Choose…</option>
          {COUNTRIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>
      <Field label="Phone or WhatsApp" name="phone" type="tel" pattern="[+()\d][\d\s().+\-]{5,24}" placeholder="+971 50 123 4567" autoComplete="tel" inputMode="tel" />
      <Field label="Best time for a call" name="preferredTime" maxLength={200} placeholder="e.g. Sunday mornings, Dubai time" />
      <fieldset className="sm:col-span-2">
        <legend className="field-label">What would you like to see? <span className="text-ink-500 font-normal">(optional)</span></legend>
        <div className="mt-2 grid grid-cols-1 min-[420px]:grid-cols-2 gap-2">
          {INTERESTS.map((i) => {
            const on = interests.includes(i.value);
            return (
              <label key={i.value} className={`flex items-center gap-4 min-h-11 px-4 rounded-lg border cursor-pointer text-sm transition-colors ${on ? 'border-blueprint/60 bg-blueprint/10 text-ink-100' : 'border-ink-100/10 text-ink-300 hover:border-ink-100/25'}`}>
                <input type="checkbox" checked={on} onChange={() => toggle(i.value)} className="h-4 w-4 accent-signal" />
                {i.label}
              </label>
            );
          })}
        </div>
      </fieldset>
      <div className="sm:col-span-2">
        <label htmlFor="demo-message" className="field-label">Anything we should know? <span className="text-ink-500 font-normal">(optional)</span></label>
        <textarea id="demo-message" name="message" maxLength={4000} className="field-input min-h-28 py-2" rows={4} placeholder="Your projects, how your team works today, or what you want to solve." />
      </div>
      {/* Spam trap: hidden from people and screen readers; bots fill it in. */}
      <div aria-hidden="true" className="sr-only">
        <label>Website<input name="website" type="text" tabIndex={-1} autoComplete="off" /></label>
      </div>
      {error && <p ref={errorRef} tabIndex={-1} role="alert" className="sm:col-span-2 text-sm text-danger">{error}</p>}
      <div className="sm:col-span-2 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-4">
        <p className="text-xs text-ink-500 max-w-sm">We use these details only to arrange your demo. They are kept in M4OS and not shared with anyone else.</p>
        <button type="submit" disabled={status === 'sending'} className="btn-primary !h-12 !px-8 w-full sm:w-auto">
          {status === 'sending' ? 'Sending…' : 'Request a demo'}
        </button>
      </div>
    </form>
  );
}

export default function DemoPage() {
  usePageMeta(PAGE);
  return (
    <MarketingLayout>
      <nav aria-label="Breadcrumb" className="text-sm text-ink-500 pt-2">
        <ol className="flex gap-2">
          <li><Link to="/" className="hover:text-ink-100">Home</Link></li>
          <li aria-hidden="true">/</li>
          <li aria-current="page">Book a demo</li>
        </ol>
      </nav>
      {/* On a phone the form comes straight after the heading (as on the demo pages of the large construction
          platforms); on a wide screen the details sit beside it. */}
      <div className="grid gap-6 lg:grid-cols-5 items-start">
        <div className="lg:col-span-2 lg:row-start-1">
          <p className="eyebrow">Book a demo</p>
          <h1 id="demo-h" className="mt-2 text-4xl sm:text-5xl font-extrabold tracking-tight">See M4OS on a project like yours</h1>
          <p className="mt-4 text-base sm:text-lg text-ink-300 leading-relaxed">A live walkthrough with the M4OS team, built around how your site and office teams work today.</p>
        </div>
        <section aria-labelledby="demo-h" className="lg:col-span-3 lg:col-start-3 lg:row-start-1 lg:row-span-2 panel p-4 sm:p-8">
          <DemoForm />
        </section>
        <div className="lg:col-span-2 lg:row-start-2 space-y-6">
          <div className="panel p-4 sm:p-6">
            <h2 className="text-lg font-bold text-ink-100 mb-4">What the demo covers</h2>
            <ul className="space-y-4 text-sm text-ink-300">
              {COVERS.map((c) => <li key={c} className="flex gap-4"><Check />{c}</li>)}
            </ul>
          </div>
          <div className="panel p-4 sm:p-6">
            <h2 className="text-lg font-bold text-ink-100 mb-4">What happens next</h2>
            <ol className="space-y-4 text-sm text-ink-300">
              {NEXT.map((n, i) => (
                <li key={n} className="flex gap-4">
                  <span aria-hidden="true" className="grid place-items-center w-6 h-6 shrink-0 rounded-full border border-blueprint/50 text-blueprint text-xs font-bold">{i + 1}</span>
                  {n}
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>
    </MarketingLayout>
  );
}
