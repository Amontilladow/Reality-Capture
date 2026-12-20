import { MarketingLayout } from '../../marketing/MarketingLayout';
import { usePageMeta } from '../../marketing/usePageMeta';
import { MARKETING_PAGES } from '../../marketing/pages';
import { COMPANY, placeholder } from '../../marketing/company';

const PAGE = MARKETING_PAGES.find((p) => p.path === '/about')!;

// DRAFT. noindex, not in the sitemap, not linked from anywhere. Becomes a
// public page only after the owner supplies and approves the official
// details in marketing/company.ts and flips `indexable` in marketing/pages.ts.
export default function AboutPage() {
  usePageMeta(PAGE);
  return (
    <MarketingLayout>
      <article className="panel p-6 sm:p-10 space-y-4">
        <h1 className="text-4xl font-extrabold tracking-tight">About M4OS</h1>
        <p className="text-ink-300 text-sm max-w-measure">M4OS develops Reality Capture by M4OS, an engineering and construction technology platform.</p>
        <dl className="text-sm text-ink-300 space-y-2">
          <div><dt className="inline text-ink-100">Legal name: </dt><dd className="inline">{COMPANY.legalName ?? placeholder('Legal company name')}</dd></div>
          <div><dt className="inline text-ink-100">Address: </dt><dd className="inline">{COMPANY.streetAddress ?? placeholder('Registered address')}</dd></div>
          <div><dt className="inline text-ink-100">Telephone: </dt><dd className="inline">{COMPANY.telephone ?? placeholder('Telephone')}</dd></div>
          <div><dt className="inline text-ink-100">Email: </dt><dd className="inline">{COMPANY.contactEmail ?? placeholder('Contact email')}</dd></div>
        </dl>
      </article>
    </MarketingLayout>
  );
}
