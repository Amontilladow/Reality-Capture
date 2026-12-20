import { Link } from 'react-router-dom';
import { MarketingLayout } from '../../marketing/MarketingLayout';
import { usePageMeta } from '../../marketing/usePageMeta';
import { MARKETING_PAGES } from '../../marketing/pages';

const PAGE = MARKETING_PAGES.find((p) => p.path === '/product/reality-capture')!;

// Every statement repeats a capability that the home and product pages already publish
// (audited against the implementation in docs/seo, 2026-12-03). Nothing new is claimed here.
const POINTS = [
  { name: 'Register captures to a place', body: 'Register 360° photos, standard photos and video against a building, level and precise location, not a loose folder of files. Every capture is tied to a place and a moment.' },
  { name: 'Play back change over time', body: 'BuildLens can play back how a location changed over time, so teams can compare what a place looked like on different dates.' },
  { name: 'Attach captures as evidence', body: 'Issues are pinned on the floor plan, with captures attached as evidence. Snags and RFIs are raised against the location or drawing they relate to.' },
];

export default function RealityCapturePage() {
  usePageMeta(PAGE);
  return (
    <MarketingLayout>
      <nav aria-label="Breadcrumb" className="text-sm text-ink-500 pt-2">
        <ol className="flex gap-2">
          <li><Link to="/" className="hover:text-ink-100">Home</Link></li>
          <li aria-hidden="true">/</li>
          <li><Link to="/product" className="hover:text-ink-100">Platform</Link></li>
          <li aria-hidden="true">/</li>
          <li aria-current="page">Reality Capture</li>
        </ol>
      </nav>
      <article className="panel p-6 sm:p-10 space-y-8">
        <header className="article-head">
          <h1 className="text-4xl sm:text-5xl font-extrabold tracking-tight">Reality Capture by M4OS: site capture tied to location</h1>
          <p className="text-ink-300 text-base sm:text-lg leading-relaxed max-w-measure mt-4">
            Reality Capture is the site-capture module of M4OS, the engineering operations platform for construction
            companies. It registers site photos, 360° imagery and video against a building, level and location, so
            site and office teams can find a capture by where it was taken.
          </p>
          <p className="text-xs text-ink-500 mt-4">Last updated 4 December 2026</p>
        </header>

        <section aria-labelledby="what-it-does">
          <h2 id="what-it-does" className="text-2xl font-bold tracking-tight mb-4">What the module does</h2>
          <ol className="grid gap-6 sm:grid-cols-3">
            {POINTS.map((p, i) => (
              <li key={p.name}>
                <h3 className="text-lg text-ink-100"><span className="tabular-nums text-ink-500 mr-2">{i + 1}.</span>{p.name}</h3>
                <p className="text-sm text-ink-300 leading-relaxed mt-2">{p.body}</p>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="platform">
          <h2 id="platform" className="text-2xl font-bold tracking-tight mb-4">Part of the M4OS platform</h2>
          <p className="text-sm text-ink-300 leading-relaxed max-w-measure">
            Reality Capture works alongside the rest of M4OS, where drawings, BIM models, issues, snags and RFIs are
            kept against the same building, level and location. Read the{' '}
            <Link to="/product" className="underline hover:text-ink-100">M4OS platform overview</Link> for how capture,
            coordination, resolution and reporting fit together.
          </p>
        </section>

        <section aria-labelledby="scope">
          <h2 id="scope" className="text-2xl font-bold tracking-tight mb-4">What it is not</h2>
          <p className="text-sm text-ink-300 leading-relaxed max-w-measure">
            It is not photogrammetry or 3D scanning software: it does not reconstruct 3D models from photographs or
            process laser scans. It registers and organises what site teams capture.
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
