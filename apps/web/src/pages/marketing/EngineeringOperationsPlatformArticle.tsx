import { Link } from 'react-router-dom';
import { MarketingLayout } from '../../marketing/MarketingLayout';
import { usePageMeta } from '../../marketing/usePageMeta';
import { MARKETING_PAGES } from '../../marketing/pages';

const PAGE = MARKETING_PAGES.find((p) => p.path === '/resources/what-is-an-engineering-operations-platform')!;

// Definition article. Descriptive and general: no statistics, no customer claims, no comparisons with named
// products. The M4OS section repeats only capabilities already published on the product pages.
const QUESTIONS = [
  'Does every record (drawing, issue, RFI, quality record, photo) point to the building, level and location it concerns?',
  'Can site teams and office teams work from the same record, without re-entering information?',
  'Does closing an item require a different person to confirm it, so problems are not closed by the person who raised the fix?',
  'Which workflows does it deliberately leave to scheduling, cost-control or document-control systems, and does it say so plainly?',
  'Is it clear which features are generally available and which are still in beta?',
];

export default function EngineeringOperationsPlatformArticle() {
  usePageMeta(PAGE);
  return (
    <MarketingLayout>
      <nav aria-label="Breadcrumb" className="text-sm text-ink-500 pt-2">
        <ol className="flex gap-2">
          <li><Link to="/" className="hover:text-ink-100">Home</Link></li>
          <li aria-hidden="true">/</li>
          <li><Link to="/resources" className="hover:text-ink-100">Resources</Link></li>
          <li aria-hidden="true">/</li>
          <li aria-current="page">Engineering operations platform</li>
        </ol>
      </nav>
      <article className="panel p-6 sm:p-10 space-y-8">
        <header className="article-head">
          <h1 className="text-4xl sm:text-5xl font-extrabold tracking-tight">What is an engineering operations platform?</h1>
          <p className="text-ink-300 text-base sm:text-lg leading-relaxed max-w-measure mt-4">
            An engineering operations platform is software that keeps the day-to-day records of engineering and construction
            delivery connected: drawings, models, site captures, issues, RFIs, quality records and progress reports, each
            tied to the project and location it belongs to, so site and office teams work from the same information.
          </p>
          <p className="text-xs text-ink-500 mt-4">Published by M4OS. Last updated 4 December 2026</p>
        </header>

        <section aria-labelledby="problem">
          <h2 id="problem" className="text-2xl font-bold tracking-tight mb-4">The problem it addresses</h2>
          <p className="text-sm text-ink-300 leading-relaxed max-w-measure">
            On many construction projects the records of day-to-day delivery are spread across messaging apps, email,
            spreadsheets, shared folders and individual photo libraries. A defect photographed on site, the drawing it
            relates to, the RFI raised about it and the person responsible for fixing it can each live in a different place.
            Information is then re-entered, goes missing or is out of date by the time someone needs it.
          </p>
        </section>

        <section aria-labelledby="covers">
          <h2 id="covers" className="text-2xl font-bold tracking-tight mb-4">What it typically covers</h2>
          <p className="text-sm text-ink-300 leading-relaxed max-w-measure">
            The category is about operational records rather than planning or accounting. These usually include drawings and
            the issues and RFIs raised against them, snagging and defect tracking, quality records such as non-conformance
            reports, site photographs and 360° captures, BIM models used for coordination, and progress reports built from
            those records. What ties them together is location: a record is useful when it is attached to a building, level
            and place.
          </p>
        </section>

        <section aria-labelledby="not">
          <h2 id="not" className="text-2xl font-bold tracking-tight mb-4">What it is not</h2>
          <p className="text-sm text-ink-300 leading-relaxed max-w-measure">
            An engineering operations platform is not a replacement for a scheduling tool, a cost-control or estimating
            system, a procurement system or an enterprise project-management suite. It is also different from a
            document-control system or common data environment, which govern how controlled documents are issued and revised.
            It sits alongside these systems and covers the site and engineering records around them.
          </p>
        </section>

        <section aria-labelledby="m4os">
          <h2 id="m4os" className="text-2xl font-bold tracking-tight mb-4">How M4OS applies the idea</h2>
          <p className="text-sm text-ink-300 leading-relaxed max-w-measure">
            M4OS is an engineering operations platform for construction companies. It ties 360° photos, drawings, BIM models,
            issues, snags and RFIs to the building, level and location they belong to. Read more about{' '}
            <Link to="/product/drawing-management" className="underline hover:text-ink-100">construction drawing management</Link>,{' '}
            <Link to="/product/bim-coordination" className="underline hover:text-ink-100">BIM and construction coordination</Link>{' '}
            (in beta),{' '}
            <Link to="/product/construction-project-management" className="underline hover:text-ink-100">construction project management</Link>{' '}
            and the <Link to="/product/reality-capture" className="underline hover:text-ink-100">Reality Capture module</Link>,
            or start with the <Link to="/product" className="underline hover:text-ink-100">platform overview</Link>.
          </p>
        </section>

        <section aria-labelledby="evaluate">
          <h2 id="evaluate" className="text-2xl font-bold tracking-tight mb-4">Five questions to ask when evaluating one</h2>
          <ol className="space-y-4 max-w-measure">
            {QUESTIONS.map((q, i) => (
              <li key={q} className="text-sm text-ink-300 leading-relaxed">
                <span className="tabular-nums text-ink-500 mr-2">{i + 1}.</span>{q}
              </li>
            ))}
          </ol>
        </section>
      </article>
    </MarketingLayout>
  );
}
