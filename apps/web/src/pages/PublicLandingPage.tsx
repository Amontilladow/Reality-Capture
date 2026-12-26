import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Wordmark } from '../components/ui/LogoMark';
import { DashCard, Glyph, NoirList, RadialGauge } from '../components/dash/Dash';
import { MarketingLayout } from '../marketing/MarketingLayout';
import { usePageMeta } from '../marketing/usePageMeta';
import { MARKETING_PAGES } from '../marketing/page-registry';
import { ContactSection } from '../components/contact/ContactForm';
import { signInIntent } from '../lib/prefetch-routes';

const PAGE = MARKETING_PAGES.find((p) => p.path === '/')!;

// Public home page (Direction 1, "Futuristic Modern Bold"). Every capability
// statement below was already published on the previous version of this
// page; nothing new is claimed here. New module claims wait for approval of
// docs/seo/FEATURE_VERIFICATION_MATRIX.md.
export default function PublicLandingPage() {
  usePageMeta(PAGE);
  return (
    <MarketingLayout>
      <Hero />
      <WhatItIs />
      <Capabilities />
      <WorkflowSequence />
      <Faq />
      <ContactSection />
      <ClosingCta />
    </MarketingLayout>
  );
}

const ICON = 'w-5 h-5 shrink-0';
const icon = (d: ReactNode) => (
  <svg viewBox="0 0 24 24" className={ICON} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
);

// The modules under the hero: each is a real, published page of the platform.
const HERO_MODULES = [
  { to: '/product/drawing-management', label: 'Site Drawing Hub', icon: icon(<><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h4" /></>) },
  { to: '/product/bim-coordination', label: 'BIM coordination', icon: icon(<><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z" /><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5" /></>) },
  { to: '/product/construction-project-management', label: 'Issues & RFIs', icon: icon(<><path d="M12 3l9.5 17h-19z" /><path d="M12 10v4M12 17.5v.01" /></>) },
  { to: '/product/reality-capture', label: 'Reality Capture', icon: icon(<><circle cx="12" cy="12" r="9" /><ellipse cx="12" cy="12" rx="4" ry="9" /><path d="M3 12h18" /></>) },
  { to: '/product', label: 'Progress reporting', icon: icon(<><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></>) },
];

function Hero() {
  return (
    <section aria-labelledby="hero-title" className="force-dark relative isolate overflow-hidden rounded-card border border-ink-100/10 bg-base-950">
      {/* Real M4 project renders at dusk: the cinematic ground for the
          headline. A navy wash from the left keeps every word of the copy at
          full contrast whatever part of the photo sits behind it. */}
      <img
        src="/branding/reality-capture-hero-dark.webp"
        srcSet="/branding/reality-capture-hero-dark-800.webp 800w, /branding/reality-capture-hero-dark-1200.webp 1200w, /branding/reality-capture-hero-dark.webp 1600w"
        sizes="(min-width: 1280px) 1248px, 100vw"
        alt=""
        aria-hidden="true"
        width={1600}
        height={900}
        decoding="async"
        {...{ fetchpriority: "high" }}
        className="absolute inset-x-0 top-0 -z-10 w-full h-[125%] object-cover object-[78%_0%]"
      />
      <div aria-hidden="true" className="absolute inset-0 -z-10 bg-gradient-to-r from-base-950 via-base-950/90 to-base-950/20" />
      <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-48 -z-10 bg-gradient-to-t from-base-950 to-transparent" />
      <div aria-hidden="true" className="gold-rule absolute inset-x-0 bottom-0" />

      <div className="px-6 sm:px-10 lg:px-16 pt-12 sm:pt-16 lg:pt-24 pb-10">
        <p className="eyebrow"><Wordmark className="text-ink-100" /> engineering operations platform</p>
        <h1 id="hero-title" className="mt-6 max-w-3xl text-4xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight leading-[1.05]">
          The engineering operations platform for <span className="text-gold">construction</span> companies.
        </h1>
        <p className="mt-6 max-w-xl text-lg sm:text-xl leading-relaxed text-ink-300">
          Connect site capture, drawings, BIM, issues and RFIs in one powerful platform.
        </p>
        <div className="mt-10 flex flex-wrap items-center gap-4">
          <Link to="/demo" className="btn-primary !h-12 !px-8 text-base">
            Book a demo
            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
          </Link>
          <Link to="/product" className="btn-secondary !h-12 !px-8 text-base">Explore <Wordmark /></Link>
        </div>
        <p className="mt-4 text-sm text-ink-500">
          Already with a company on <Wordmark />? <Link to="/signup" className="underline underline-offset-4 hover:text-ink-100">Create an account</Link> with your company’s signup code.
        </p>

        <ul aria-label="Platform modules" className="mt-16 lg:mt-24 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 border-t border-ink-100/10">
          {HERO_MODULES.map((m) => (
            <li key={m.label} className="border-b lg:border-b-0 border-ink-100/10 lg:[&:not(:first-child)]:border-l">
              <Link to={m.to} className="group flex items-center gap-2 h-16 px-2 lg:px-4 text-sm font-semibold text-ink-300 hover:text-ink-100 transition-colors">
                <span className="text-ink-500 group-hover:text-gold transition-colors">{m.icon}</span>
                {m.label}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function SectionHead({ id, eyebrow, title, className = '' }: { id?: string; eyebrow: string; title: string; className?: string }) {
  return (
    <div className={className}>
      <p className="eyebrow">{eyebrow}</p>
      <h2 id={id} className="mt-2 text-3xl font-bold tracking-tight">{title}</h2>
    </div>
  );
}

function WhatItIs() {
  return (
    <section aria-labelledby="what-it-is" className="panel p-6 sm:p-10">
      <SectionHead id="what-it-is" eyebrow="The platform" title="What M4OS is" className="mb-8" />
      <p className="text-base sm:text-lg text-ink-300 leading-relaxed mb-8">
        M4OS is an engineering operations platform for construction companies. It ties 360° photos,
        drawings, BIM models, issues, snags and RFIs to the building, level and location they belong to,
        so site and office teams work from the same record. Site capture is provided by{' '}
        <Link to="/product/reality-capture" className="text-ink-100 underline decoration-blueprint/60 underline-offset-4 hover:decoration-blueprint">Reality Capture by M4OS</Link>,
        a module of the platform.
      </p>
      <div className="grid gap-8 lg:grid-cols-3 text-sm text-ink-300 leading-relaxed">
        <div className="lg:border-r lg:border-ink-100/10 lg:pr-8">
          <h3 className="text-lg font-bold text-ink-100 mb-2">A platform for site and office teams</h3>
          <p>
            M4OS is built for contractors and engineering teams that run construction projects, so that
            captures, drawings, BIM models and open items stay connected to the place they relate to instead of
            living in separate folders and spreadsheets.
          </p>
        </div>
        <div className="lg:border-r lg:border-ink-100/10 lg:pr-8">
          <h3 className="text-lg font-bold text-ink-100 mb-2">What it is not</h3>
          <p>
            It is not photogrammetry or 3D scanning software. It does not reconstruct 3D models from photographs
            or process laser scans. It registers photos, 360° imagery and video against a building, level and
            location, and connects them with drawings, BIM models, issues and RFIs. It is also not a scheduling,
            cost-control or estimating system: it covers the site and engineering records around those workflows.
          </p>
        </div>
        <div>
          <h3 className="text-lg font-bold text-ink-100 mb-2">Learn more</h3>
          <p>
            Read the <Link to="/product" className="underline hover:text-ink-100">platform overview</Link> for how
            capture, coordination, resolution and reporting fit together, or see{' '}
            <Link to="/product/drawing-management" className="underline hover:text-ink-100">construction drawing management</Link>,{' '}
            <Link to="/product/bim-coordination" className="underline hover:text-ink-100">BIM and construction coordination</Link>,{' '}
            <Link to="/product/construction-project-management" className="underline hover:text-ink-100">construction project management</Link>{' '}
            and the <Link to="/product/reality-capture" className="underline hover:text-ink-100">Reality Capture module</Link>, or read{' '}
            <Link to="/resources/what-is-an-engineering-operations-platform" className="underline hover:text-ink-100">what an engineering operations platform is</Link>.
          </p>
        </div>
      </div>
    </section>
  );
}

function Capabilities() {
  return (
    <section aria-label="What it does" className="grid gap-6 lg:grid-cols-3">
      <div id="capture" className="scroll-mt-6 min-w-0">
        <DashCard title="Capture" className="h-full">
          <p className="text-sm text-ink-300 leading-relaxed">
            Register 360° photos, standard photos, and video against a building, level, and precise
            location, not a loose folder of files. Every capture is tied to a place and a moment, so
            BuildLens can play back how a location changed over time.
          </p>
          <div className="mt-auto pt-6 flex flex-wrap items-end gap-x-2 gap-y-2">
            <span className="text-6xl font-display font-extrabold tracking-tight leading-none text-blueprint">360°</span>
            <span className="text-sm text-ink-300 mb-2">photos, pinned in place</span>
          </div>
          <div className="flex gap-2 mt-4" aria-hidden="true">
            {['Building', 'Level', 'Room'].map((t, i) => (
              <span key={t} className={`flex-1 h-10 rounded-full px-4 flex items-center text-xs font-semibold ${i === 2 ? 'bg-blueprint/15 text-blueprint border border-blueprint/40' : 'border border-ink-500/40 text-ink-300'}`}>{t}</span>
            ))}
          </div>
        </DashCard>
      </div>

      <div id="coordinate" className="scroll-mt-6 min-w-0">
        <DashCard title="Coordinate" tone="noir" className="h-full">
          <p className="text-sm text-on-noir/80 leading-relaxed mb-4">
            Issues are pinned on the floor plan, with captures attached as evidence. Snags and RFIs are
            raised against the location or drawing they relate to. Assign an owner and set a deadline on each.
          </p>
          <NoirList
            empty=""
            items={[
              { key: 'i', title: 'Issues', meta: 'Pinned to a drawing, with an owner and deadline', icon: <Glyph name="flag" />, state: 'flag' },
              { key: 's', title: 'Snags', meta: 'Fixed, then verified', icon: <Glyph name="check" />, state: 'idle' },
              { key: 'r', title: 'RFIs', meta: 'Raised against a drawing, then answered', icon: <Glyph name="doc" />, state: 'idle' },
            ]}
          />
        </DashCard>
      </div>

      <div id="resolve" className="scroll-mt-6 min-w-0">
        <DashCard title="Resolve" className="h-full">
          <p className="text-sm text-ink-300 leading-relaxed">
            Non-conformance reports move through a two-step close: issued, responded to, then
            confirmed by a different person. A Risk Engine scores exposure from project records,
            and a person can assess or override a score.
          </p>
          <div className="mt-auto pt-4">
            <RadialGauge value={14} max={25} label="Illustrative risk score" caption="of 25" />
            <p className="text-xs text-ink-500 text-center mt-2">Illustrative score, human assessment available</p>
          </div>
        </DashCard>
      </div>
    </section>
  );
}

const WORKFLOW_STEPS = [
  { label: 'Capture', body: '360° photos, standard photos, and video, registered against a precise location.' },
  { label: 'Coordinate', body: 'Issues, snags, and RFIs raised against the drawing and location they relate to.' },
  { label: 'Resolve', body: 'A two-step close: responded to, then confirmed by a different person.' },
  { label: 'Report', body: 'Risk scores and progress reports built from project records.' },
];

function WorkflowSequence() {
  return (
    <section id="how-it-works" className="panel p-6 sm:p-10 scroll-mt-6">
      <SectionHead eyebrow="How it works" title="How it fits together" className="mb-8" />
      <ol className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
        {WORKFLOW_STEPS.map((step, i) => (
          <li key={step.label} className="relative border-t border-ink-100/15 pt-6">
            <span aria-hidden="true" className={`absolute -top-px left-0 h-px w-16 ${i === 0 ? 'bg-blueprint' : 'bg-ink-100/40'}`} />
            <div className="flex items-baseline gap-4">
              <span className="font-display text-3xl font-extrabold tabular-nums text-ink-500/70">{String(i + 1).padStart(2, '0')}</span>
              <span className="text-lg font-bold text-ink-100">{step.label}</span>
            </div>
            <p className="text-sm text-ink-300 leading-relaxed mt-2">{step.body}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

const FAQ = [
  { q: 'What is M4OS?', a: 'M4OS is an engineering operations platform for construction companies. It supports site documentation, BIM coordination and issue tracking, and links captures, issues, snags and RFIs to the building, level and location they relate to.' },
  { q: 'What is Reality Capture by M4OS?', a: 'Reality Capture by M4OS is the site-capture module of the M4OS platform. It registers 360° photos, standard photos and video against a building, level and location.' },
  { q: 'Who is it for?', a: 'Contractors and engineering teams that run construction projects, including site engineers, BIM and coordination teams and project managers.' },
  { q: 'Is it photogrammetry or 3D scanning software?', a: 'No. It does not create 3D models from photographs or process laser scans. It organises photos, 360° imagery, video, drawings, BIM models and site issues so teams can find and act on them by location.' },
  { q: 'How do I get access?', a: 'Sign in with an existing account, or create an account using your company’s signup code.' },
];

function Faq() {
  return (
    <section aria-labelledby="faq" className="panel p-6 sm:p-10">
      <SectionHead id="faq" eyebrow="Questions" title="Frequently asked questions" className="mb-8" />
      <dl className="grid gap-x-10 gap-y-6 lg:grid-cols-2">
        {FAQ.map((f) => (
          <div key={f.q} className="border-t border-ink-100/10 pt-4">
            <dt className="text-base font-bold text-ink-100">{f.q}</dt>
            <dd className="text-sm text-ink-300 leading-relaxed mt-2">{f.a}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function ClosingCta() {
  return (
    <section className="force-dark relative isolate overflow-hidden rounded-card border border-ink-100/10 bg-base-900 p-8 sm:p-12 flex flex-col lg:flex-row lg:items-end lg:justify-between gap-8">
      <div aria-hidden="true" className="absolute inset-0 -z-10 bg-grid-fine opacity-70" />
      <div aria-hidden="true" className="gold-rule absolute inset-x-0 top-0" />
      <div>
        <p className="eyebrow">Get started</p>
        <h2 className="mt-2 text-4xl sm:text-5xl font-extrabold tracking-tight">Bring your project into focus.</h2>
        <p className="text-ink-300 text-base mt-4 max-w-xl">
          See it on a project like yours, or sign in to pick up where your team left off.
        </p>
      </div>
      <div className="flex flex-wrap gap-4">
        <Link to="/demo" className="btn-primary !h-12 !px-8 text-base">Book a demo</Link>
        <Link to="/login" {...signInIntent} className="btn-secondary !h-12 !px-8 text-base">Sign in</Link>
      </div>
    </section>
  );
}
