// MOE, the owner's personal brand (owner's brief and logo concept, 31 Dec 2026): custom geometric lettering, kept
// independent of the M4OS product brand. The M is two stems joined at the top by a V that reaches the baseline, with
// a mint fold under its left arm; the O is a true circle of the same weight; the E is three slanted bars without a
// spine, the top bar in mint. Drawn on a 345 x 100 grid with a stroke weight of 15, so it stays crisp from a 16 px
// favicon to a full-width footer, and takes its colours from the surface it sits on.
// The same paths are in the static brand files (apps/web/personal/public/brand/); keep them in step.

export const MOE_VIEWBOX = '0 0 345 100';
export const MOE_MAIN = 'M0 0H15V100H0ZM107 0H122V100H107ZM15 0H34.5L61 73.1L87.5 0H107L70.75 100H51.25ZM185 0a50 50 0 1 1 0 100a50 50 0 1 1 0-100ZM185 15a35 35 0 1 0 0 70a35 35 0 1 0 0-70ZM257 42.5H327L318 57.5H248ZM257 85H345L336 100H248Z';
export const MOE_ACCENT = 'M15 50L33.125 100H15ZM257 0H345L336 15H248Z';

export type MoeTone = 'ink' | 'ivory';
export const MOE_COLOURS: Record<MoeTone, { main: string; accent: string }> = {
  ink: { main: '#121210', accent: '#3E9C7F' },   // on ivory and light surfaces
  ivory: { main: '#F2EEE6', accent: '#A6DCC2' }, // on charcoal and near-black surfaces
};

/** The MOE logo. `title` makes it an image with that name; without it the logo is decorative. */
export function MoeLogo({ tone = 'ink', className = '', title }: { tone?: MoeTone; className?: string; title?: string }) {
  const c = MOE_COLOURS[tone];
  return (
    <svg viewBox={MOE_VIEWBOX} className={className} role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true} focusable="false">
      <path d={MOE_MAIN} fill={c.main} fillRule="evenodd" />
      <path d={MOE_ACCENT} fill={c.accent} />
    </svg>
  );
}

/** MOE with the full name as a quieter second line: the primary lockup, for the footer. */
export function MoeLockup({ tone = 'ink', name, className = '' }: { tone?: MoeTone; name: string; className?: string }) {
  return (
    <span className={`inline-flex flex-col items-start gap-4 ${className}`}>
      <MoeLogo tone={tone} title="MOE" className="h-8 w-auto" />
      <span className="ps-fullname">{name}</span>
    </span>
  );
}
