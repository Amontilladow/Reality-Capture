import { Link } from 'react-router-dom';
import { MarketingLayout } from '../MarketingLayout';
import { usePageMeta } from '../usePageMeta';
import { MARKETING_PAGES } from '../page-registry';

const PAGE = MARKETING_PAGES.find((p) => p.path === '/demo')!;

// "Book a demo". The request form is switched off for now: visitors book by email, so the page stores nothing.
// To restore the form, revert the commit that replaced it.
const DEMO_EMAIL = 'info@m4os.com';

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

function Check() {
  return (
    <svg viewBox="0 0 24 24" className="w-5 h-5 shrink-0 text-ok mt-0" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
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
      {/* On a phone the booking line comes straight after the heading (as on the demo pages of the large construction
          platforms); on a wide screen the details sit beside it. */}
      <div className="grid gap-6 lg:grid-cols-5 items-start">
        <div className="lg:col-span-2 lg:row-start-1">
          <p className="eyebrow">Book a demo</p>
          <h1 id="demo-h" className="mt-2 text-4xl sm:text-5xl font-extrabold tracking-tight">See M4OS on a project like yours</h1>
          <p className="mt-4 text-base sm:text-lg text-ink-300 leading-relaxed">A live walkthrough with the M4OS team, built around how your site and office teams work today.</p>
        </div>
        <section aria-labelledby="demo-h" className="lg:col-span-3 lg:col-start-3 lg:row-start-1 lg:row-span-2 panel p-4 sm:p-8">
          <p className="text-base text-ink-300 leading-relaxed">
            To book a demo, email us at{' '}
            <a href={`mailto:${DEMO_EMAIL}?subject=M4OS%20demo`} className="underline break-all text-ink-100">{DEMO_EMAIL}</a>.
          </p>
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
