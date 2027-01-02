// The names of M4OS's own apps as artwork, never typed text. NEXUS and FORMA are cut from their brand boards;
// VYRA has no board, so its letters are drawn to match, with FORMA's R and A. REALITY (the Reality Capture icon)
// is drawn in NEXUS's lettering, its E copied from the NEXUS board (owner, 2 Jan 2027). AMNEX is cut from the
// owner's horizontal logo file.
import nexus from '../../assets/wordmarks/nexus.png';
import forma from '../../assets/wordmarks/forma.png';
import vyra from '../../assets/wordmarks/vyra.svg';
import reality from '../../assets/wordmarks/reality.svg';
import amnex from '../../assets/wordmarks/amnex.png';

export const APP_WORDMARKS: Record<string, { src: string; ratio: number }> = {
  NEXUS: { src: nexus, ratio: 283 / 50 },
  FORMA: { src: forma, ratio: 492 / 91 },
  VYRA: { src: vyra, ratio: 377 / 74 },
  REALITY: { src: reality, ratio: 334 / 50 },
  AMNEX: { src: amnex, ratio: 430 / 50 },
};
