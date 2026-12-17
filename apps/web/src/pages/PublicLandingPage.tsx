import { Link } from 'react-router-dom';
import { Wordmark } from '../components/ui/LogoMark';
import { BrandPanel } from '../components/brand/BrandPanel';
import { DashCard, Glyph, NoirList, RadialGauge } from '../components/dash/Dash';
import { MarketingLayout } from '../marketing/MarketingLayout';
import { usePageMeta } from '../marketing/usePageMeta';
import { MARKETING_PAGES } from '../marketing/page-registry';
import { ContactSection } from '../components/contact/ContactForm';

const PAGE = MARKETING_PAGES.find((p) => p.path === '/')!;

// Public home page. Every capability statement below was already published
// on the previous version of this page; nothing new is claimed here. New
// module claims wait for approval of docs/seo/FEATURE_VERIFICATION_MATRIX.md.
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

function Hero() {
  return (
    <section className="grid gap-6 lg:grid-cols-2 lg:min-h-[42rem]">
      <div className="flex flex-col justify-center py-8 lg:py-16 lg:pr-6">
        <p className="text-sm text-ink-300 mb-4"><Wordmark /> engineering operations platform</p>
        <h1 className="text-4xl sm:text-5xl font-light tracking-tight leading-[1.1]">The engineering operations platform for construction companies.</h1>
        <p className="text-ink-300 text-base sm:text-lg leading-relaxed max-w-measure mt-6">
          M4OS is an engineering operations platform for construction companies. It ties 360° photos,
          drawings, BIM models, issues, snags and RFIs to the building, level and location they belong to,
          so site and office teams work from the same record. Site capture is provided by{' '}
          <Link to="/product/reality-capture" className="underline hover:text-ink-100">Reality Capture by M4OS</Link>,
          a module of the platform.
        </p>
        <div className="flex flex-wrap items-center gap-4 mt-8">
          <Link to="/login" className="btn h-12 px-8 bg-signal text-on-signal text-base hover:bg-signal-hover">Sign in</Link>
          <Link to="/signup" className="btn-secondary !h-12 !px-8 text-base">Create an account</Link>
        </div>
        <p className="text-sm text-ink-500 mt-4">Creating an account needs your company’s signup code.</p>
        <ul aria-label="Capture, coordinate, resolve" className="flex gap-2 mt-10 max-w-xl">
          {[
            { label: 'Capture', cls: 'bg-ink-100 text-base-800' },
            { label: 'Coordinate', cls: 'bg-sun text-noir' },
            { label: 'Resolve', cls: 'dash-stripes border border-base-600 text-ink-100' },
          ].map((s) => (
            <li key={s.label} className={`flex-1 h-11 rounded-full px-4 flex items-center text-xs font-medium ${s.cls}`}>{s.label}</li>
          ))}
        </ul>
      </div>
      <BrandPanel className="min-h-[24rem] lg:min-h-0" showThemeToggle={false} />
    </section>
  );
}

function WhatItIs() {
  return (
    <section aria-labelledby="what-it-is" className="panel p-6 sm:p-8">
      <h2 id="what-it-is" className="text-3xl font-light tracking-tight mb-4">What M4OS is</h2>
      <div className="grid gap-6 lg:grid-cols-3 text-sm text-ink-300 leading-relaxed">
        <div>
          <h3 className="text-base text-ink-100 mb-2">A platform for site and office teams</h3>
          <p>
            M4OS is built for contractors and engineering teams that run construction projects, so that
            captures, drawings, BIM models and open items stay connected to the place they relate to instead of
            living in separate folders and spreadsheets.
          </p>
        </div>
        <div>
          <h3 className="text-base text-ink-100 mb-2">What it is not</h3>
          <p>
            It is not photogrammetry or 3D scanning software. It does not reconstruct 3D models from photographs
            or process laser scans. It registers photos, 360° imagery and video against a building, level and
            location, and connects them with drawings, BIM models, issues and RFIs. It is also not a scheduling,
            cost-control or estimating system: it covers the site and engineering records around those workflows.
          </p>
        </div>
        <div>
          <h3 className="text-base text-ink-100 mb-2">Learn more</h3>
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
            <span className="text-6xl font-light tracking-tight leading-none">360°</span>
            <span className="text-sm text-ink-300 mb-2">photos, pinned in place</span>
          </div>
          <div className="flex gap-2 mt-4" aria-hidden="true">
            {['Building', 'Level', 'Room'].map((t, i) => (
              <span key={t} className={`flex-1 h-10 rounded-full px-4 flex items-center text-xs font-medium ${i === 2 ? 'bg-sun text-noir' : 'border border-ink-500/50'}`}>{t}</span>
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
  { label: 'Capture', body: '360° photos, standard photos, and video, registered against a precise location.', cls: 'bg-ink-100 text-base-800' },
  { label: 'Coordinate', body: 'Issues, snags, and RFIs raised against the drawing and location they relate to.', cls: 'bg-sun text-noir' },
  { label: 'Resolve', body: 'A two-step close: responded to, then confirmed by a different person.', cls: 'dash-stripes border border-base-600 text-ink-100' },
  { label: 'Report', body: 'Risk scores and progress reports built from project records.', cls: 'border border-ink-500/50 text-ink-100' },
];

function WorkflowSequence() {
  return (
    <section id="how-it-works" className="panel p-6 sm:p-8 scroll-mt-6">
      <h2 className="text-3xl font-light tracking-tight mb-6">How it fits together</h2>
      <ol className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
        {WORKFLOW_STEPS.map((step, i) => (
          <li key={step.label}>
            <div className={`h-12 rounded-full px-6 flex items-center justify-between text-sm font-medium ${step.cls}`}>
              <span>{step.label}</span>
              <span className="tabular-nums opacity-70">{i + 1}</span>
            </div>
            <p className="text-sm text-ink-300 leading-relaxed mt-4 px-2">{step.body}</p>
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
    <section aria-labelledby="faq" className="panel p-6 sm:p-8">
      <h2 id="faq" className="text-3xl font-light tracking-tight mb-6">Frequently asked questions</h2>
      <dl className="grid gap-6 lg:grid-cols-2">
        {FAQ.map((f) => (
          <div key={f.q}>
            <dt className="text-base text-ink-100">{f.q}</dt>
            <dd className="text-sm text-ink-300 leading-relaxed mt-2">{f.a}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function ClosingCta() {
  return (
    <section className="dash-card-noir p-8 sm:p-12 flex flex-col lg:flex-row lg:items-end lg:justify-between gap-8">
      <div>
        <h2 className="text-4xl sm:text-5xl font-light tracking-tight text-on-noir">Bring your project into focus.</h2>
        <p className="text-on-noir/80 text-base mt-4 max-w-xl">
          Sign in to pick up where your team left off, or create an account with your company’s signup code.
        </p>
      </div>
      <div className="flex flex-wrap gap-4">
        <Link to="/login" className="btn h-12 px-8 bg-signal text-on-signal text-base hover:bg-signal-hover">Sign in</Link>
        <Link to="/signup" className="btn h-12 px-8 border border-on-noir/40 text-on-noir text-base hover:bg-noir-hover">Create an account</Link>
      </div>
    </section>
  );
}
