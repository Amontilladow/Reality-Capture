import { Link } from 'react-router-dom';
import { MarketingLayout } from '../../marketing/MarketingLayout';
import { usePageMeta } from '../../marketing/usePageMeta';
import { MARKETING_PAGES } from '../../marketing/pages';

const PAGE = MARKETING_PAGES.find((p) => p.path === '/product')!;

// Every statement here repeats a capability that the previous public home
// page already published. New module claims (drawings, documents, GIS, AI
// and so on) are deliberately absent until the owner approves
// docs/seo/FEATURE_VERIFICATION_MATRIX.md.
const STEPS = [
  { name: 'Capture', body: 'Register 360° photos, standard photos and video against a building, level and precise location, not a loose folder of files. Every capture is tied to a place and a moment, so BuildLens can play back how a location changed over time.' },
  { name: 'Coordinate', body: 'Issues, snags and RFIs live on the same floor plan as the capture that raised them. Drop a pin, assign an owner, set a deadline, and every open item stays on the drawing it belongs to.' },
  { name: 'Resolve', body: 'Non-conformance reports move through a two-step close: issued, responded to, and confirmed by a different role. A Risk Engine scores exposure from real signals, and a person can assess or override every score.' },
  { name: 'Report', body: 'Risk scores and progress reports are built from what actually happened on the project.' },
];

export default function ProductPage() {
  usePageMeta(PAGE);
  return (
    <MarketingLayout>
      <nav aria-label="Breadcrumb" className="text-sm text-ink-500 pt-2">
        <ol className="flex gap-2">
          <li><Link to="/" className="hover:text-ink-100">Home</Link></li>
          <li aria-hidden="true">/</li>
          <li aria-current="page">Platform overview</li>
        </ol>
      </nav>
      <article className="panel p-6 sm:p-10 space-y-8">
        <header>
          <h1 className="text-4xl sm:text-5xl font-light tracking-tight">Reality Capture by M4OS: platform overview</h1>
          <p className="text-ink-300 text-base sm:text-lg leading-relaxed max-w-measure mt-4">
            Reality Capture by M4OS is an engineering and construction technology platform developed by M4OS. It keeps
            site captures, drawings, BIM models and open items connected to the building, level and location they
            belong to, for contractors and engineering teams.
          </p>
          <p className="text-xs text-ink-500 mt-4">Last updated 2 December 2026</p>
        </header>

        <section aria-labelledby="loop">
          <h2 id="loop" className="text-2xl font-light tracking-tight mb-4">How the platform works</h2>
          <ol className="grid gap-6 sm:grid-cols-2">
            {STEPS.map((s, i) => (
              <li key={s.name}>
                <h3 className="text-lg text-ink-100"><span className="tabular-nums text-ink-500 mr-2">{i + 1}.</span>{s.name}</h3>
                <p className="text-sm text-ink-300 leading-relaxed mt-2">{s.body}</p>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="scope">
          <h2 id="scope" className="text-2xl font-light tracking-tight mb-4">What it is, and what it is not</h2>
          <p className="text-sm text-ink-300 leading-relaxed max-w-measure">
            It is a site documentation and coordination platform. It is not photogrammetry or 3D scanning software: it
            does not reconstruct 3D models from photographs or process laser scans. It does not claim to replace a
            complete construction management suite.
          </p>
        </section>

        <section aria-labelledby="access">
          <h2 id="access" className="text-2xl font-light tracking-tight mb-4">Getting access</h2>
          <p className="text-sm text-ink-300 leading-relaxed max-w-measure">
            <Link to="/login" className="underline hover:text-ink-100">Sign in</Link> with an existing account, or{' '}
            <Link to="/signup" className="underline hover:text-ink-100">create an account</Link> using your company’s signup code.
          </p>
        </section>
      </article>
    </MarketingLayout>
  );
}
