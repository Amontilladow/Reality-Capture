import type { ReactNode } from 'react';

// Settings and admin pages share one layout (Direction 1), the way Procore,
// Autodesk Construction Cloud and Fieldwire lay out account settings: each
// section has its name and a plain explanation in a left column, and its
// controls in a panel on the right. On phones the two stack. A panel's main
// action sits in a footer band, so every section saves the same way.

/** The page body under a PageHeader: wide enough for the two columns. */
export function SettingsLayout({ intro, children }: { intro?: ReactNode; children: ReactNode }) {
  return (
    <div className="p-4 sm:p-6 max-w-6xl">
      {intro && <div className="text-sm text-ink-500 max-w-3xl pb-6">{intro}</div>}
      <div className="divide-y divide-base-700/60">{children}</div>
    </div>
  );
}

export function SettingsSection({
  title,
  description,
  aside,
  footer,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  /** Extra content under the description, such as a status badge or a link. */
  aside?: ReactNode;
  /** The section's main action(s), drawn in a band under the controls. */
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="grid items-start gap-4 py-6 first:pt-0 last:pb-0 lg:grid-cols-[18rem_minmax(0,1fr)] lg:gap-8">
      <div className="min-w-0">
        <h2 className="font-display text-base font-bold tracking-tight text-ink-100">{title}</h2>
        {description && <div className="text-sm text-ink-500 mt-2 leading-relaxed">{description}</div>}
        {aside && <div className="mt-4">{aside}</div>}
      </div>
      <div className="panel tick-frame min-w-0 overflow-hidden">
        <div className="p-4 sm:p-6 space-y-4">{children}</div>
        {footer && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-base-700/60 bg-base-900/40 px-4 sm:px-6 py-4">
            {footer}
          </div>
        )}
      </div>
    </section>
  );
}

/** The current state of a connection: a small label, the value, and a badge. */
export function SettingsStatus({ label, value, detail, badge }: { label: string; value: ReactNode; detail?: ReactNode; badge?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-base-700/60 bg-base-900/40 px-4 py-4">
      <div className="min-w-0">
        <p className="eyebrow">{label}</p>
        <p className="text-sm font-semibold text-ink-100 mt-2 break-words">{value}</p>
        {detail && <p className="text-xs text-ink-500 mt-2 break-words">{detail}</p>}
      </div>
      {badge}
    </div>
  );
}
