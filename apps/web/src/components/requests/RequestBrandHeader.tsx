import { REQUEST_LOGOS } from '../../lib/request-branding';

/** One company logo per corner: M4 Contracting on the left, MFour Building Contracting on the right. Logos keep their proportions. */
export function RequestBrandHeader() {
  const [left, right] = REQUEST_LOGOS;
  const img = (l: typeof left | typeof right, testId: string) => (
    <img data-testid={testId} src={l.src} alt={l.alt} width={l.width} height={l.height} className="h-10 w-auto max-w-[44vw] object-contain rounded-sm" />
  );
  return (
    <div data-testid="request-brand-header" className="flex items-center justify-between gap-2 pb-4 border-b border-base-600">
      {img(left, 'request-logo-left')}
      {img(right, 'request-logo-right')}
    </div>
  );
}
