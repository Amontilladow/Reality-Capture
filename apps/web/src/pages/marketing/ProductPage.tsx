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
  { name: 'Coordinate', body: 'Issues are pinned on the floor plan, with captures attached as evidence. Snags and RFIs are raised against the location or drawing they relate to. Assign an owner and set a deadline on each.' },
  { name: 'Resolve', body: 'Non-conformance reports move through a two-step close: issued, responded to, then confirmed by a different person. A Risk Engine scores exposure from project records, and a person can assess or override a score.' },
  { name: 'Report', body: 'Risk scores and progress reports are built from project records.' },
];

export default function ProductPage() {
  usePageMeta(PAGE);
  return (
    <MarketingLayout>
      <nav aria-label="Breadcrumb" className="text-sm text-ink-500 pt-2">
        <ol className="flex gap-2">
          <li><Link to="/" className="hover:text-ink-100">Home</Link></li>
          <li aria-hidden="true">/</li>
          <li aria-current="page">Platform</li>
        </ol>
      </nav>
      <article className="panel p-6 sm:p-10 space-y-8">
        <header className="article-head">
          <h1 className="text-4xl sm:text-5xl font-extrabold tracking-tight">The M4OS engineering platform</h1>
          <p className="text-ink-300 text-base sm:text-lg leading-relaxed max-w-measure mt-4">
            M4OS is an engineering operations platform for construction companies. It keeps site captures, drawings,
            BIM models and open items connected to the building, level and location they belong to, for contractors
            and engineering teams. Explore{' '}
            <Link to="/product/drawing-management" className="underline hover:text-ink-100">construction drawing management</Link>,{' '}
            <Link to="/product/bim-coordination" className="underline hover:text-ink-100">BIM and construction coordination</Link>,{' '}
            <Link to="/product/construction-project-management" className="underline hover:text-ink-100">construction project management</Link>{' '}
            and the <Link to="/product/reality-capture" className="underline hover:text-ink-100">Reality Capture module</Link> for site capture.
          </p>
          <p className="text-xs text-ink-500 mt-4">Last updated 4 December 2026</p>
        </header>

        <section aria-labelledby="loop">
          <h2 id="loop" className="text-2xl font-bold tracking-tight mb-4">How the platform works</h2>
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
          <h2 id="scope" className="text-2xl font-bold tracking-tight mb-4">What it is, and what it is not</h2>
          <p className="text-sm text-ink-300 leading-relaxed max-w-measure">
            M4OS addresses engineering and construction operations workflows: site records, coordination and sign-off. It
            is not photogrammetry or 3D scanning software: it does not reconstruct 3D models from photographs or process
            laser scans. It does not replace scheduling, cost-control, estimating or enterprise project-management
            systems.
          </p>
        </section>

        <section aria-labelledby="access">
          <h2 id="access" className="text-2xl font-bold tracking-tight mb-4">Getting access</h2>
          <p className="text-sm text-ink-300 leading-relaxed max-w-measure">
            <Link to="/login" className="underline hover:text-ink-100">Sign in</Link> with an existing account, or{' '}
            <Link to="/signup" className="underline hover:text-ink-100">create an account</Link> using your company’s signup code.
          </p>
        </section>
      </article>
    </MarketingLayout>
  );
}
