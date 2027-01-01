import byM4os from '../../assets/products/by-m4os.png';
import formaWordmark from '../../assets/products/forma-wordmark.svg';
import nexusWordmark from '../../assets/products/nexus-wordmark.png';
import vyraWordmark from '../../assets/products/vyra-wordmark.png';
import vyraEmblem from '../../assets/products/vyra-emblem.png';
import nexusEmblem from '../../assets/nexus/emblem.png';
import { FORMA_ART } from './brand';

const ART = {
  FORMA: { emblem: FORMA_ART.emblem, wordmark: formaWordmark },
  NEXUS: { emblem: nexusEmblem, wordmark: nexusWordmark },
  VYRA: { emblem: vyraEmblem, wordmark: vyraWordmark },
};

/**
 * One lockup for every product: the same tile, the same emblem box, the same letter height and the same "by M4OS".
 * The letters are each product's own artwork, never a typed font.
 */
export function ProductLockup({ name, id }: { name: keyof typeof ART; id: string }) {
  return (
    <div className="fm-lockup">
      <span className="fm-tile"><img src={ART[name].emblem} alt="" /></span>
      <h2 id={id}><img className="fm-wordmark" src={ART[name].wordmark} alt={name} /></h2>
      <img className="fm-by" src={byM4os} alt="by M4OS" />
    </div>
  );
}
