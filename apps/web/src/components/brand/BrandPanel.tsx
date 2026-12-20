import { ThemeToggle } from '../ui/ThemeToggle';
import { LogoMark, Wordmark } from '../ui/LogoMark';

// The brand visual beside the sign-in forms (Direction 1, "Futuristic Modern
// Bold"). Real M4 project renders at dusk under a Deep Navy wash, the gold
// and silver emblem with the M4OS wordmark, the Reality Capture by M4OS
// module identity, and three short lines on what the platform connects.
// It stays in the dark palette (.force-dark) in both themes: it is a
// photograph, and the emblem is drawn for a dark ground.
//
// Layout: the emblem block and the capability list are ordinary flex
// children (top / flex-1 / bottom), never absolutely positioned against the
// panel's corners, so they cannot overlap at any panel height.
const LINES = [
  { title: 'Drawings and revisions', body: 'One register for every sheet, with its approval status' },
  { title: 'Issues, RFIs and snags', body: 'Raised against the drawing or location they relate to' },
  { title: 'Reality Capture', body: '360° photos pinned to building, level and room' },
];

export function BrandPanel({ className = '', showThemeToggle = true }: { className?: string; showThemeToggle?: boolean }) {
  return (
    <div className={`force-dark relative isolate rounded-card overflow-hidden border border-ink-100/10 bg-base-950 ${className}`}>
      <div aria-hidden="true" className="absolute inset-0 -z-10 bg-cover bg-center" style={{ backgroundImage: 'url(/branding/reality-capture-hero-dark.webp)' }} />
      <div aria-hidden="true" className="absolute inset-0 -z-10 bg-gradient-to-b from-base-950/90 via-base-950/70 to-base-950" />
      <div aria-hidden="true" className="gold-rule absolute inset-x-0 bottom-0" />

      {/* Theme toggle in the panel's top-right corner, above the content layer. */}
      {showThemeToggle && (
        <div className="absolute z-10 top-6 right-6 w-12 h-12 rounded-full border border-ink-100/15 bg-base-900/80 flex items-center justify-center">
          <ThemeToggle tooltip={false} />
        </div>
      )}

      <div className="relative h-full flex flex-col p-8 lg:p-12">
        <div className="flex-1 min-h-0 flex flex-col justify-center gap-6">
          <LogoMark className="w-24 h-24" alt="M4OS emblem" />
          <div>
            <Wordmark className="text-5xl text-ink-100" />
            <p className="mt-4 text-sm font-semibold text-ink-300">Reality Capture by <Wordmark /></p>
          </div>
          <p className="max-w-sm text-2xl font-display font-bold tracking-tight leading-snug text-ink-100">
            The engineering operations platform for construction companies.
          </p>
        </div>

        <ul className="hidden lg:grid gap-4 [@media(max-height:719px)]:!hidden" aria-label="What M4OS connects">
          {LINES.map((l) => (
            <li key={l.title} className="flex items-start gap-4 border-t border-ink-100/10 pt-4">
              <span aria-hidden="true" className="mt-2 w-1.5 h-1.5 rounded-full bg-gold shrink-0" />
              <span>
                <span className="block text-sm font-bold text-ink-100">{l.title}</span>
                <span className="block text-xs text-ink-500">{l.body}</span>
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-6 text-eyebrow font-bold uppercase tracking-[0.2em] text-ink-500">Build smarter. Operate better.</p>
      </div>
    </div>
  );
}
