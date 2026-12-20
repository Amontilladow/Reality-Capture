import { Link } from 'react-router-dom';
import { MarketingLayout } from '../../marketing/MarketingLayout';
import { usePageMeta } from '../../marketing/usePageMeta';
import { MARKETING_PAGES } from '../../marketing/pages';

export interface ModulePoint { name: string; body: string }
export interface ModuleLink { to: string; label: string }

// Shared layout for the M4OS platform sub-pages. Content lives in each page file so
// every statement can be reviewed against docs/seo/FEATURE_VERIFICATION_MATRIX.md.
export function ModulePage(props: {
  path: string;
  crumb: string;
  h1: string;
  intro: string;
  heading: string;
  points: ModulePoint[];
  notTitle: string;
  notBody: string;
  note?: { title: string; body: string };
  related: ModuleLink[];
}) {
  const page = MARKETING_PAGES.find((p) => p.path === props.path)!;
  usePageMeta(page);
  return (
    <MarketingLayout>
      <nav aria-label="Breadcrumb" className="text-sm text-ink-500 pt-2">
        <ol className="flex gap-2">
          <li><Link to="/" className="hover:text-ink-100">Home</Link></li>
          <li aria-hidden="true">/</li>
          <li><Link to="/product" className="hover:text-ink-100">Platform</Link></li>
          <li aria-hidden="true">/</li>
          <li aria-current="page">{props.crumb}</li>
        </ol>
      </nav>
      <article className="panel p-6 sm:p-10 space-y-8">
        <header className="article-head">
          <h1 className="text-4xl sm:text-5xl font-extrabold tracking-tight">{props.h1}</h1>
          <p className="text-ink-300 text-base sm:text-lg leading-relaxed max-w-measure mt-4">{props.intro}</p>
          <p className="text-xs text-ink-500 mt-4">Last updated {page.lastModified === '2026-12-04' ? '4 December 2026' : page.lastModified}</p>
        </header>

        <section aria-labelledby="what-it-does">
          <h2 id="what-it-does" className="text-2xl font-bold tracking-tight mb-4">{props.heading}</h2>
          <ol className="grid gap-6 sm:grid-cols-2">
            {props.points.map((p, i) => (
              <li key={p.name}>
                <h3 className="text-lg text-ink-100"><span className="tabular-nums text-ink-500 mr-2">{i + 1}.</span>{p.name}</h3>
                <p className="text-sm text-ink-300 leading-relaxed mt-2">{p.body}</p>
              </li>
            ))}
          </ol>
        </section>

        {props.note && (
          <section aria-labelledby="status">
            <h2 id="status" className="text-2xl font-bold tracking-tight mb-4">{props.note.title}</h2>
            <p className="text-sm text-ink-300 leading-relaxed max-w-measure">{props.note.body}</p>
          </section>
        )}

        <section aria-labelledby="scope">
          <h2 id="scope" className="text-2xl font-bold tracking-tight mb-4">{props.notTitle}</h2>
          <p className="text-sm text-ink-300 leading-relaxed max-w-measure">{props.notBody}</p>
        </section>

        <section aria-labelledby="related">
          <h2 id="related" className="text-2xl font-bold tracking-tight mb-4">Part of the M4OS platform</h2>
          <p className="text-sm text-ink-300 leading-relaxed max-w-measure">
            Read the <Link to="/product" className="underline hover:text-ink-100">M4OS platform overview</Link>
            {props.related.map((r, i) => (
              <span key={r.to}>{i === props.related.length - 1 ? ', or see ' : ', see '}<Link to={r.to} className="underline hover:text-ink-100">{r.label}</Link></span>
            ))}
            . <Link to="/login" className="underline hover:text-ink-100">Sign in</Link> with an existing account, or{' '}
            <Link to="/signup" className="underline hover:text-ink-100">create an account</Link> using your company’s signup code.
          </p>
        </section>
      </article>
    </MarketingLayout>
  );
}
