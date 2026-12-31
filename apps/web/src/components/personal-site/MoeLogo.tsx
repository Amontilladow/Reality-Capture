import { useId } from 'react';

// MOE, the owner's personal brand, drawn from the logo concept he uploaded (31 Dec 2026) and kept independent of the
// M4OS product brand: a wide geometric M whose V meets the right stem at the top, with a teal fold under its left arm;
// an oval O; and an E of three bars with angled ends and no spine, the top bar in amber gold. Traced on a 100-unit
// letter height, so it stays crisp from a 16 px favicon to a full-width footer.
// The same paths are in the static brand files (apps/web/personal/public/brand/); keep them in step.

export const MOE_VIEWBOX = '0 -2 403 104';
export const MOE_LETTERS =
  'M0 0L77.3 60.7L150.7 0L150.7 100L137.3 100L137.3 30.7L77.3 83.3L14.7 28.4L14.7 100L0 100Z'
  + 'M160.7 49.5a61 51.5 0 1 0 122 0a61 51.5 0 1 0 -122 0ZM175.2 49.5a46.5 37 0 1 1 93 0a46.5 37 0 1 1 -93 0Z'
  + 'M297.3 43L380 43L373 57L297.3 57Z'
  + 'M297.3 84L398.7 84L384 100L283.3 100Z';
export const MOE_TEAL = 'M30.7 58.7L31.3 74.7L54.7 100L75.3 100Z';
export const MOE_GOLD = 'M280.7 0L402 0L386 16L296.7 16Z';

/** ivory: silver-white letters, for charcoal and near-black surfaces. ink: near-black letters, for ivory surfaces. */
export type MoeTone = 'ink' | 'ivory';

/** The MOE logo. `title` makes it an image with that name; without it the logo is decorative. */
export function MoeLogo({ tone = 'ink', className = '', title }: { tone?: MoeTone; className?: string; title?: string }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  return (
    <svg viewBox={MOE_VIEWBOX} className={className} role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true} focusable="false">
      <defs>
        <linearGradient id={`${id}g`} x1="0" x2="1"><stop offset="0" stopColor="#F8DE8A" /><stop offset="1" stopColor="#E0A23A" /></linearGradient>
        <linearGradient id={`${id}t`} x1="0" x2="1"><stop offset="0" stopColor="#18B5AC" /><stop offset="1" stopColor="#0E8C8C" /></linearGradient>
        <linearGradient id={`${id}s`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#F6F5F1" /><stop offset="1" stopColor="#D5D7D8" /></linearGradient>
      </defs>
      <path d={MOE_LETTERS} fill={tone === 'ivory' ? `url(#${id}s)` : '#121210'} fillRule="evenodd" />
      <path d={MOE_TEAL} fill={`url(#${id}t)`} />
      <path d={MOE_GOLD} fill={`url(#${id}g)`} />
    </svg>
  );
}

/** MOE with the full name as a quieter, widely spaced second line: the primary lockup, for the footer. */
export function MoeLockup({ tone = 'ink', name, className = '' }: { tone?: MoeTone; name: string; className?: string }) {
  return (
    <span className={`inline-flex flex-col items-start gap-2 ${className}`}>
      <MoeLogo tone={tone} title="MOE" className="h-8 w-auto" />
      <span className="ps-fullname">{name}</span>
    </span>
  );
}
