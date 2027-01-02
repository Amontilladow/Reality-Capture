import { APP_WORDMARKS } from './app-wordmarks';

/** An app's name in its own lettering and the ink around it. M4OS keeps its gold 4; any other name is plain text. */
export function AppWordmark({ name, height }: { name: string; height?: number }) {
  // One cap height for every name. A container sets --mark-h to change them together (the app tiles do).
  const cap = height ? `${height}px` : 'var(--mark-h, 12px)';
  if (name === 'M4OS') return <span className="app-tile-text">M<span className="text-gold">4</span>OS</span>;
  const mark = APP_WORDMARKS[name];
  if (!mark) return <>{name}</>;
  const mask = `url("${mark.src}") center / contain no-repeat`;
  // Shrinks with its tile on a narrow phone, keeping its proportions.
  return <span role="img" aria-label={name} className="inline-block bg-current align-middle" style={{ width: `calc(${cap} * ${mark.ratio})`, maxWidth: '100%', aspectRatio: String(mark.ratio), mask, WebkitMask: mask }} />;
}
