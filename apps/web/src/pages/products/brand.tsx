// FORMA by M4OS identity: the approved vector files, and its favicon while a FORMA page is open.
import { useLayoutEffect } from 'react';
import emblem from '../../assets/forma/01_forma_emblem_color.svg';
import horizontalDark from '../../assets/forma/06_forma_horizontal_dark.svg';
import horizontalLight from '../../assets/forma/07_forma_horizontal_light.svg';
import appIcon from '../../assets/forma/08_forma_app_icon.svg';
import favicon from '../../assets/forma/09_forma_favicon_24px.svg';
import './forma_design_tokens.css';
import './forma.css';

export const FORMA_ART = { emblem, horizontalDark, horizontalLight, appIcon, favicon };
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
