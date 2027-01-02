import { APP_WORDMARKS } from './app-wordmarks';

/** An app's name in its own lettering and the ink around it. M4OS keeps its gold 4; any other name is plain text. */
export function AppWordmark({ name, height = 12 }: { name: string; height?: number }) {
  if (name === 'M4OS') return <span>M<span className="text-gold">4</span>OS</span>;
  const mark = APP_WORDMARKS[name];
  if (!mark) return <>{name}</>;
  const mask = `url("${mark.src}") center / contain no-repeat`;
  // Shrinks with its tile on a narrow phone, keeping its proportions.
  return <span role="img" aria-label={name} className="inline-block bg-current align-middle" style={{ width: height * mark.ratio, maxWidth: '100%', aspectRatio: String(mark.ratio), mask, WebkitMask: mask }} />;
}
