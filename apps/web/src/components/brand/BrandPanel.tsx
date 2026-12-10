import { useThemeStore } from '../../store/theme.store';
import { ThemeToggle } from '../ui/ThemeToggle';
import { Wordmark } from '../ui/LogoMark';

// The brand visual shared by the auth screens and the public landing page:
// a real project photo behind the mark, darkened at top and bottom (where
// the chips sit) so every existing white-text element keeps the same
// contrast it always had, with floating capability chips in the dashboard
// theme. The photo itself follows the site's own light/dark toggle (not a
// separate "panel theme") -- reality-capture-hero-dark.webp at night,
// reality-capture-hero-light.webp by day; same crop, same treatment,
// different time of day, so the panel never feels like a different mode
// of its own.
//
// The mark itself is the one real logo file (logo-mark.png, same asset the
// header nav uses) -- not a second, separately-coloured rendering of it.
// An earlier pass ran the bare ribbon shape through a WebGL "liquid glass"
// shader here, dropping the tile and the red horizon stripe and recolouring
// it; next to the header it read as two different logos, so that's gone.
//
// Layout: the chip stack, the centered mark/wordmark, and the bottom card
// are stacked as ordinary flex children (top / flex-1 center / bottom),
// not independently absolutely-positioned layers pinned to the panel's
// corners. That's what actually stops them from ever overlapping -- the
// previous version positioned the center block with no awareness of how
// tall it rendered, so it collided with the chips or the card any time the
// panel wasn't exactly the one height that was eyeballed during review.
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

      {/* Theme toggle in the panel's top-right corner, on a light disc. */}
      {showThemeToggle && (
        <div className="absolute z-10 top-5 right-5 w-14 h-14 rounded-full bg-base-950 flex items-center justify-center">
          <ThemeToggle tooltip={false} />
        </div>
      )}

      <div className="relative h-full flex flex-col px-8 py-8 lg:py-10">
        {/* Stacked chips, top left: a sun card over a noir one. They only show
            where the panel is wide and tall enough (lg and up, 760px of height
            or more); on a phone or a short window they'd crowd the mark. */}
        <div aria-hidden="true" className="hidden lg:block [@media(max-height:759px)]:!hidden">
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

        {/* The real logo mark, wordmark and tagline, centered in whatever
            room is left between the chips and the card. */}
        <div className="flex-1 min-h-0 flex flex-col items-center justify-center text-center gap-2">
          <img
            src="/logo-mark.png"
            alt="Reality Capture logo"
            className="w-24 h-24 sm:w-28 sm:h-28 rounded-2xl shadow-lg shadow-black/50"
          />
          <p className="mt-2 text-2xl sm:text-3xl tracking-[0.3em] text-white">
            <span className="font-light">REALITY</span> <span className="font-semibold">CAPTURE</span>
          </p>
          <p className="text-sm tracking-wide text-white/70">by <Wordmark /></p>
          <p className="mt-2 text-sm text-white/60">Capture / Analyze / Automate / Single source of truth</p>
        </div>

        {/* Hatched strip and a white card, bottom left. */}
        <div aria-hidden="true" className="hidden lg:flex [@media(max-height:759px)]:!hidden items-end gap-4">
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
    </div>
  );
}
