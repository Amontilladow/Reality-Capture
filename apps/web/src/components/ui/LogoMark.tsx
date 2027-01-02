/** The M4OS emblem: the gold and silver ribbon R over its light line and
 * horizon, exactly as drawn in the official artwork (public/logo-mark.png).
 * public/branding/m4os-emblem.webp is the same artwork with its black
 * backdrop lifted out, so on the Deep Navy theme the ribbons sit directly on
 * the page with no square tile around them. In the light theme the emblem
 * keeps its dark tile (.emblem in index.css), because the silver ribbon needs
 * a dark ground to read. */
export function LogoMark({ className = 'w-6 h-6', alt = 'M4OS' }: { className?: string; alt?: string }) {
  return (
    <span className={`emblem ${className}`}>
      <img src="/branding/m4os-emblem.webp" alt={alt} width={256} height={256} className="w-full h-full" />
    </span>
  );
}

/** The M4OS wordmark, set in Manrope ExtraBold with a measured, modest
 * letter-spacing. Brand rule: the "4" carries the gold of the emblem's
 * ribbon, a fixed brand colour that does not follow the theme. */
export function Wordmark({ className = '' }: { className?: string }) {
  return (
    <span className={`wordmark ${className}`}>
      M<span className="wordmark-4">4</span>OS
    </span>
  );
}

/** The brand lockup for the public and sign-in pages: emblem, a hairline
 * divider and the M4OS wordmark, in one fixed proportion (the wordmark's cap
 * height is about half the emblem). The "module" variant carries a product
 * module's name over "by M4OS", the Reality Capture by M4OS identity. */
export function BrandLockup({ size = 'lg', module }: { size?: 'md' | 'lg'; module?: string }) {
  const lg = size === 'lg';
  if (module) {
    return (
      <div className="inline-flex items-center gap-2">
        <LogoMark alt="" className={lg ? 'w-11 h-11' : 'w-9 h-9'} />
        <div className="leading-tight">
          <div className={`${lg ? 'text-lg' : 'text-base'} font-display font-bold tracking-tight text-ink-100`}>{module}</div>
          <div className="text-xs text-ink-500">by <Wordmark /></div>
        </div>
      </div>
    );
  }
  return (
    <div className="inline-flex items-center gap-4">
      <LogoMark alt="" className={lg ? 'w-12 h-12' : 'w-9 h-9'} />
      <span aria-hidden="true" className={`w-px ${lg ? 'h-8' : 'h-6'} bg-ink-100/20`} />
      <Wordmark className={lg ? 'text-2xl' : 'text-xl'} />
    </div>
  );
}
