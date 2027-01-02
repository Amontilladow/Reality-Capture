// FORMA by M4OS identity: the approved vector files, and its favicon while a FORMA page is open.
import { useLayoutEffect } from 'react';
import emblem from '../../assets/forma/01_forma_emblem_color.svg';
import horizontalDark from '../../assets/forma/horizontal-dark.png';
import horizontalLight from '../../assets/forma/horizontal-light.png';
import appIcon from '../../assets/forma/08_forma_app_icon.svg';
import favicon from '../../assets/forma/09_forma_favicon_24px.svg';
import { useThemeStore } from '../../store/theme.store';
import './forma.css';

export const FORMA_ART = { emblem, horizontalDark, horizontalLight, appIcon, favicon };
/** The approved lockup, in the ink of the current theme. The name is always this artwork, never typed text. */
export function FormaLogo() {
  const theme = useThemeStore((s) => s.theme);
  return <img src={theme === 'light' ? horizontalLight : horizontalDark} alt="FORMA by M4OS" className="h-12 w-auto" />;
}
export const FORMA_TAGLINE = 'Intelligent Formwork Engineering';

export function useFormaFavicon(): void {
  useLayoutEffect(() => {
    const old = [...document.head.querySelectorAll('link[rel="icon"]')];
    old.forEach((link) => link.remove());
    const link = Object.assign(document.createElement('link'), { rel: 'icon', type: 'image/svg+xml', href: favicon });
    document.head.append(link);
    return () => {
      link.remove();
      document.head.append(...old);
    };
  }, []);
}
