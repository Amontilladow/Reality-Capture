// NEXUS by M4OS identity: its logo, emblem and browser icons. Colours, type and controls are M4OS's own.
import { useLayoutEffect, type ReactNode } from 'react';
import emblem from '../../assets/nexus/emblem.png';
import horizontalDark from '../../assets/nexus/horizontal-dark.png';
import horizontalLight from '../../assets/nexus/horizontal-light.png';
import { useThemeStore } from '../../store/theme.store';

const LINKS = [
  { rel: 'icon', type: 'image/png', href: '/nexus/favicon.png' },
  { rel: 'apple-touch-icon', href: '/nexus/apple-touch-icon.png' },
  { rel: 'manifest', href: '/nexus/manifest.webmanifest' },
];

/** NEXUS's browser icons while a NEXUS page is open. */
export function useNexusIcons() {
  useLayoutEffect(() => {
    // Put M4OS's own icons aside and bring them back on leaving.
    const restore = LINKS.map((attrs) => {
      const old = [...document.head.querySelectorAll(`link[rel="${attrs.rel}"]`)];
      old.forEach((link) => link.remove());
      const link = Object.assign(document.createElement('link'), attrs);
      document.head.append(link);
      return () => { link.remove(); document.head.append(...old); };
    });
    return () => restore.forEach((undo) => undo());
  }, []);
}

/** The approved lockup, in the ink of the current theme. The name is always this artwork, never typed text. */
export function NexusTitle() {
  const theme = useThemeStore((s) => s.theme);
  return <img src={theme === 'light' ? horizontalLight : horizontalDark} alt="NEXUS by M4OS" className="h-12 w-auto" />;
}

/** A loading or empty state under the emblem. */
export function Blank({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-4 py-12 text-center">
      <img src={emblem} alt="" className="h-16 w-16" />
      <p className="text-sm text-ink-500">{children}</p>
    </div>
  );
}
