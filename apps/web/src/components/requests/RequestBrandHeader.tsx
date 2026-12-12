import { LogoMark } from '../ui/LogoMark';
import { REQUEST_LOGOS } from '../../lib/request-branding';

/** Platform mark on the left, both company logos together on the right. Wraps on a narrow screen; logos keep their proportions. */
export function RequestBrandHeader() {
  return (
    <div data-testid="request-brand-header" className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-base-600">
      <div className="flex items-center gap-2">
        <LogoMark className="w-8 h-8" />
        <span className="text-sm font-semibold text-ink-100">Reality Capture</span>
      </div>
      <div className="flex items-center gap-2 ml-auto" data-testid="request-brand-logos">
        {REQUEST_LOGOS.map((l) => (
          <img key={l.key} src={l.src} alt={l.alt} width={l.width} height={l.height} className="h-8 w-auto max-w-[40vw] object-contain rounded-sm" />
        ))}
      </div>
    </div>
  );
}
