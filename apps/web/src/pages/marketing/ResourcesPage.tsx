import { Link } from 'react-router-dom';
import { MarketingLayout } from '../../marketing/MarketingLayout';
import { usePageMeta } from '../../marketing/usePageMeta';
import { MARKETING_PAGES } from '../../marketing/pages';

const PAGE = MARKETING_PAGES.find((p) => p.path === '/resources')!;

export default function ResourcesPage() {
  usePageMeta(PAGE);
  return (
    <MarketingLayout>
      <nav aria-label="Breadcrumb" className="text-sm text-ink-500 pt-2">
        <ol className="flex gap-2">
          <li><Link to="/" className="hover:text-ink-100">Home</Link></li>
          <li aria-hidden="true">/</li>
          <li aria-current="page">Resources</li>
        </ol>
      </nav>
      <article className="panel p-6 sm:p-10 space-y-8">
        <header className="article-head">
          <h1 className="text-4xl sm:text-5xl font-extrabold tracking-tight">M4OS resources</h1>
          <p className="text-ink-300 text-base sm:text-lg leading-relaxed max-w-measure mt-4">
            Plain-language guides from M4OS on engineering operations in construction: how site drawings, issues, RFIs,
            quality records and BIM models fit together, and what to look for in software that manages them.
          </p>
          <p className="text-xs text-ink-500 mt-4">Last updated 4 December 2026</p>
        </header>

        <section aria-labelledby="guides">
          <h2 id="guides" className="text-2xl font-bold tracking-tight mb-4">Guides</h2>
          <h3 className="text-lg text-ink-100">
            <Link to="/resources/what-is-an-engineering-operations-platform" className="underline hover:text-ink-100">What is an engineering operations platform?</Link>
          </h3>
          <p className="text-sm text-ink-300 leading-relaxed max-w-measure mt-2">
            A definition of the category, what it typically covers, how it differs from scheduling, cost-control and document
            control systems, and five questions to ask when evaluating one.
          </p>
        </section>

        <section aria-labelledby="platform">
          <h2 id="platform" className="text-2xl font-bold tracking-tight mb-4">About the M4OS platform</h2>
          <p className="text-sm text-ink-300 leading-relaxed max-w-measure">
            See the <Link to="/product" className="underline hover:text-ink-100">M4OS platform overview</Link>, or go straight to{' '}
            <Link to="/product/drawing-management" className="underline hover:text-ink-100">construction drawing management</Link>,{' '}
            <Link to="/product/bim-coordination" className="underline hover:text-ink-100">BIM and construction coordination</Link>,{' '}
            <Link to="/product/construction-project-management" className="underline hover:text-ink-100">construction project management</Link>{' '}
            or the <Link to="/product/reality-capture" className="underline hover:text-ink-100">Reality Capture module</Link>.
          </p>
        </section>
      </article>
    </MarketingLayout>
  );
}
