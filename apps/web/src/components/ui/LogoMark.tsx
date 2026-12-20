import { useId } from 'react';

/** The app's icon mark (public/logo-mark.png): the M4OS gold and silver
 * ribbon R over its planet horizon, cropped from the official brand
 * sheet. Rendered as an iOS-style squircle (30% corner radius). The browser
 * tab and home-screen icons (favicon*, apple-touch-icon, m4os-icon-*) carry
 * the Horizon "M4" instead (public/branding/m4os-icon.svg). A faint ring keeps the dark tile's edge
 * visible on the dark theme's Jet Black canvas. */
export function LogoMark({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <img
      src="/logo-mark.png"
      alt="Reality Capture"
      className={`${className} rounded-[30%] shrink-0 ring-1 ring-ink-100/15`}
    />
  );
}

/** The logo with the product name beside it, for the public and sign-in
 * pages. A real lockup (a 44px mark with a two-line name) rather than a
 * small mark inside an outlined pill, which read as a button. */
export function BrandLockup({ size = 'lg' }: { size?: 'md' | 'lg' }) {
  const lg = size === 'lg';
  return (
    <div className="inline-flex items-center gap-2">
      <LogoMark className={lg ? 'w-11 h-11' : 'w-9 h-9'} />
      <div className="leading-tight">
        <div className={`${lg ? 'text-xl' : 'text-base'} font-semibold tracking-tight text-ink-100`}>Reality Capture</div>
        <div className="text-xs text-ink-500">by <Wordmark /></div>
      </div>
    </div>
  );
}

/** The M4OS wordmark: the "Horizon" letters (wide, heavy, with the M's stems
 * split from its V and the 4's bar broken at its stem), drawn as vector
 * artwork so no font licence is involved. Letters take the current text
 * colour, so the mark follows the theme; brand rule: the "4" keeps the gold
 * of the R symbol's ribbon, a fixed colour. The mark is sized to the cap
 * height of the surrounding text (0.72em) and sits on its baseline, so it
 * drops into a sentence ("by M4OS") as well as a header. Source artwork:
 * public/branding/m4os-horizon-wordmark.svg. */
export function Wordmark({ className = '' }: { className?: string }) {
  const id = useId().replace(/:/g, '');
  const gold = `url(#m4os-gold-${id})`;
  return (
    <span className={`inline-flex items-baseline ${className}`} role="img" aria-label="M4OS">
      <svg
        viewBox="0 0 646 100"
        aria-hidden="true"
        focusable="false"
        style={{ height: '0.72em', width: 'auto', overflow: 'visible' }}
      >
        <defs>
          <linearGradient id={`m4os-gold-${id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#FBD13F" />
            <stop offset="0.5" stopColor="#E8AC15" />
            <stop offset="1" stopColor="#C07E0B" />
          </linearGradient>
        </defs>
        <path d="M0,0 L33.89,0 L75,35.08 L116.11,0 L150,0 L75,64 Z" fill="currentColor" />
        <rect x="0" y="27.77" width="22" height="72.23" fill="currentColor" />
        <rect x="128" y="27.77" width="22" height="72.23" fill="currentColor" />
        <g transform="translate(180 0)" fill={gold}>
          <rect x="0" y="54" width="71" height="22" />
          <rect x="80" y="0" width="22" height="100" />
          <rect x="111" y="54" width="13" height="22" />
          <path d="M0,45 L41.18,0 L71,0 L29.82,45 Z" />
        </g>
        <rect x="347" y="11" width="128" height="78" rx="39" fill="none" stroke="currentColor" strokeWidth="22" />
        <path
          transform="translate(516 0)"
          d="M130,11 H30.5 A19.5,19.5 0 0 0 11,30.5 A19.5,19.5 0 0 0 30.5,50 H99.5 A19.5,19.5 0 0 1 119,69.5 A19.5,19.5 0 0 1 99.5,89 H0"
          fill="none"
          stroke="currentColor"
          strokeWidth="22"
        />
      </svg>
    </span>
  );
}
