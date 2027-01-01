// NEXUS by M4OS identity: switches the theme and icons on while a NEXUS page is open, and draws the logos.
import { useLayoutEffect, useState, type ReactNode } from 'react';
import horizontalDark from '../../assets/nexus/horizontal-dark.png';
import horizontalLight from '../../assets/nexus/horizontal-light.png';
import emblem from '../../assets/nexus/emblem.png';
import { useThemeStore } from '../../store/theme.store';
import './nexus.css';

const LINKS = [
  { rel: 'icon', type: 'image/png', href: '/nexus/favicon.png' },
  { rel: 'apple-touch-icon', href: '/nexus/apple-touch-icon.png' },
  { rel: 'manifest', href: '/nexus/manifest.webmanifest' },
];

/** Returns true once the theme is on, so nothing inside reads the old colours. */
export function useNexusBrand(): boolean {
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    document.documentElement.dataset.brand = 'nexus';
    // Put M4OS's own icons aside and bring them back on leaving.
    const restore = LINKS.map((attrs) => {
      const old = [...document.head.querySelectorAll(`link[rel="${attrs.rel}"]`)];
      old.forEach((link) => link.remove());
      const link = Object.assign(document.createElement('link'), attrs);
      document.head.append(link);
      return () => { link.remove(); document.head.append(...old); };
    });
    setReady(true);
    return () => {
      delete document.documentElement.dataset.brand;
      restore.forEach((undo) => undo());
    };
  }, []);
  return ready;
}

// Cut from the brand board (the same pixels, background removed).
const LOGOS = { dark: horizontalDark, light: horizontalLight };

export function NexusLogo() {
  const theme = useThemeStore((s) => s.theme);
  return <img src={LOGOS[theme]} alt="NEXUS by M4OS" className="h-10 w-auto" />;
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
