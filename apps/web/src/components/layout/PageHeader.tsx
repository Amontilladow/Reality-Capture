import type { ReactNode } from 'react';
import { useDocumentTitle } from '../../lib/hooks/use-document-title';
import { Breadcrumbs } from '../ui/Breadcrumbs';
import type { Crumb } from '../ui/Breadcrumbs';

export function PageHeader({
  breadcrumbs,
  eyebrow,
  title,
  brand,
  subtitle,
  actions,
  tabs,
}: {
  breadcrumbs?: Crumb[];
  eyebrow?: string;
  title: string;
  /** A logo shown in place of the title text; `title` still names the browser tab. */
  brand?: ReactNode;
  subtitle?: string;
  actions?: ReactNode;
  /** A tab bar (PageTabs) drawn under the title, inside the sticky header. */
  tabs?: ReactNode;
}) {
  useDocumentTitle(title);

  const bar = (
    <div className={`${tabs ? '' : 'border-b border-base-600/60 bg-base-950/60 backdrop-blur md:sticky md:top-0 z-10 '}px-4 sm:px-6 flex flex-col items-stretch md:flex-row md:items-center justify-between gap-2 md:gap-4 ${breadcrumbs || subtitle ? 'py-4' : 'min-h-16 py-4'}`}>
      {/* Title block: breadcrumbs or a quiet eyebrow above one strong title.
          No accent bar or chip; the title's size and weight are the
          hierarchy, and the page's own content gets the color. */}
      <div className="min-w-0 shrink">
        {breadcrumbs && <Breadcrumbs items={breadcrumbs} />}
        {eyebrow && (
          <div className="text-eyebrow font-semibold uppercase tracking-[0.12em] text-ink-500 mb-0 truncate">{eyebrow}</div>
        )}
        {/* On a phone the title wraps (one scale step smaller) rather than
            truncating to "Rep..." beside the actions; the actions drop to
            their own row underneath. */}
        <h1 className="text-xl md:text-2xl font-display font-bold tracking-tight break-words md:truncate">{brand ?? title}</h1>
        {subtitle && <p className="text-xs text-ink-500 mt-0 max-w-3xl">{subtitle}</p>}
      </div>
      {actions && (
        // min-w-0 lets this shrink below its content's natural width once
        // both it and the title (above) have given up what they can; the
        // action buttons then wrap onto a second line (right-aligned)
        // instead of widening the whole page, which would drag the sidebar
        // nav off-screen too; see LAUNCH_READINESS.md. Wrapping, not a
        // horizontal scroll, so no button is ever half cut off. The title
        // keeps a plain auto flex-basis (not flex-1, which resolves to
        // basis 0% and would let it collapse to nothing whenever the
        // actions row alone doesn't fit) so it shrinks proportionally with
        // the actions row instead of disappearing first.
        <div className="flex flex-wrap md:justify-end items-center gap-2 min-w-0 shrink">{actions}</div>
      )}
    </div>
  );
  if (!tabs) return bar;
  return (
    <div className="border-b border-base-600/60 bg-base-950/60 backdrop-blur md:sticky md:top-0 z-10">
      {bar}
      <div className="px-4 sm:px-6 pb-4">{tabs}</div>
    </div>
  );
}
