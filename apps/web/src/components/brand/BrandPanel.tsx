import { useThemeStore } from '../../store/theme.store';
import { ThemeToggle } from '../ui/ThemeToggle';
import { LiquidLogo } from './liquid/LiquidLogo';

// The brand visual shared by the auth screens and the public landing page:
// a real project photo behind the mark, darkened at top and bottom (where
// the chips sit) so every existing white-text element keeps the same
// contrast it always had, with floating capability chips in the dashboard
// theme. The photo itself follows the site's own light/dark toggle (not a
// separate "panel theme") -- reality-capture-hero-dark.webp at night,
// reality-capture-hero-light.webp by day; same crop, same treatment,
// different time of day, so the panel never feels like a different mode
// of its own.
export function BrandPanel({ className = '', showThemeToggle = true }: { className?: string; showThemeToggle?: boolean }) {
  const theme = useThemeStore((s) => s.theme);
  const backgroundImage = theme === 'light' ? '/branding/reality-capture-hero-light.webp' : '/branding/reality-capture-hero-dark.webp';

  return (
    <div className={`relative rounded-[2.5rem] overflow-hidden bg-black ${className}`}>
      <div aria-hidden="true" className="absolute inset-0 bg-cover bg-center" style={{ backgroundImage: `url(${backgroundImage})` }} />
      {/* Same role a solid black field used to play: keeps every chip and
          the wordmark at their original contrast regardless of which photo
          (or which part of it) sits underneath. Darkest at top and bottom,
          where the chips actually are; the middle band (behind the mark
          and wordmark) is left lighter on purpose so the photo still reads
          as a real place, not just a tinted backdrop. */}
      <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-b from-black/85 via-black/55 to-black/85" />

      {/* The ribbon R as liquid glass (paper-design/liquid-logo shader, recoloured
          from its original chrome tones to a cool, translucent glass palette), with
          the wordmark and tagline set as real text beneath it. */}
      <div className="absolute inset-0 flex flex-col items-center justify-center px-8 text-center">
        <LiquidLogo highlight="#EAF6FF" shadow="#123A4D" className="w-52 h-52 sm:w-60 sm:h-60" label="Reality Capture logo" />
        <p className="mt-2 text-2xl sm:text-3xl tracking-[0.35em] text-white">
          <span className="font-light">REALITY</span> <span className="font-semibold">CAPTURE</span>
        </p>
        <p className="mt-2 text-sm tracking-wide text-white/70">by M4OS</p>
        <p className="mt-4 text-sm text-white/60">Capture / Analyze / Automate / Single source of truth</p>
      </div>

      {/* Theme toggle in the panel's top-right corner, on a light disc. */}
      {showThemeToggle && (
        <div className="absolute top-5 right-5 w-14 h-14 rounded-full bg-base-950 flex items-center justify-center">
          <ThemeToggle />
        </div>
      )}

      {/* Stacked chips, top left: a sun card over a noir one. They only show
          where the panel is wide and tall enough (lg and up, 760px of height
          or more); on a phone or a short window they covered the logo. */}
      <div aria-hidden="true" className="hidden lg:block [@media(max-height:759px)]:!hidden absolute top-8 left-8">
        <div className="relative w-64 rounded-2xl bg-sun text-noir px-4 py-4">
          <div className="flex items-start justify-between gap-4">
            <span className="text-sm font-medium">360° site captures</span>
            <span className="w-2 h-2 rounded-full bg-noir mt-2" />
          </div>
          <span className="block text-xs mt-2">Pinned to building, level and room</span>
        </div>
        <div className="ml-8 -mt-2 w-60 rounded-b-2xl bg-noir text-on-noir px-4 pt-4 pb-4 flex items-center justify-between">
          <span className="text-xs text-on-noir/80">Linked to BIM elements</span>
          <span className="w-2 h-2 rounded-full bg-sun" />
        </div>
      </div>

      {/* Hatched strip and a white card, bottom left. */}
      <div aria-hidden="true" className="hidden lg:flex [@media(max-height:759px)]:!hidden absolute bottom-10 left-8 right-8 items-end gap-4">
        <div className="w-64 rounded-2xl bg-base-800 text-ink-100 px-4 py-4">
          <div className="flex items-start justify-between gap-4">
            <span className="text-sm font-medium">Issues, RFIs and snags</span>
            <span className="w-2 h-2 rounded-full bg-sun mt-2" />
          </div>
          <span className="block text-xs text-ink-300 mt-2">Tracked against what was actually built</span>
          <div className="flex gap-2 mt-4">
            {['Capture', 'Analyze', 'Automate'].map((t) => (
              <span key={t} className="badge bg-base-700 text-ink-300">{t}</span>
            ))}
          </div>
        </div>
        <div className="flex-1 h-16 rounded-2xl dash-stripes-light" />
      </div>
    </div>
  );
}
