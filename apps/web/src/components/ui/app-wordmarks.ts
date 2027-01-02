// The names of M4OS's own apps as artwork, never typed text. All five are drawn in one alphabet, NEXUS's lettering,
// at one cap height (owner, 2 Jan 2027).
import vyra from '../../assets/wordmarks/vyra.svg';
import nexus from '../../assets/wordmarks/nexus.svg';
import reality from '../../assets/wordmarks/reality.svg';
import amnex from '../../assets/wordmarks/amnex.svg';
import forma from '../../assets/wordmarks/forma.svg';

export const APP_WORDMARKS: Record<string, { src: string; ratio: number }> = {
  VYRA: { src: vyra, ratio: 228 / 50 },
  NEXUS: { src: nexus, ratio: 295 / 50 },
  REALITY: { src: reality, ratio: 346 / 50 },
  AMNEX: { src: amnex, ratio: 304 / 50 },
  FORMA: { src: forma, ratio: 299 / 50 },
};
