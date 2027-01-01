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
 * One lockup for every product: the same band, the same emblem box, the same letter height and the same "by M4OS".
 * The approved wordmarks are light artwork, so the band is the M4OS dark surface in both themes.
 */
export function ProductLockup({ name, id }: { name: keyof typeof ART; id?: string }) {
  const Title = id ? 'h2' : 'h1';
  return (
    <div className="force-dark flex items-center gap-4 rounded-lg bg-base-900 px-4 py-4">
      <img className="h-12 w-12 shrink-0 object-contain" src={ART[name].emblem} alt="" />
      <div className="min-w-0">
        <Title id={id} className="leading-none"><img className="h-5 w-auto" src={ART[name].wordmark} alt={name} /></Title>
        <img className="mt-2 h-3 w-auto" src={byM4os} alt="by M4OS" />
      </div>
    </div>
  );
}
