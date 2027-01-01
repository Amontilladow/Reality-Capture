import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useDialog } from '../../lib/hooks/use-dialog';
import { decodeToCanvas, fullFrameCorners, type CornerPoints } from '../../lib/scanner/pipeline';

// The step after every photo: the picture itself with its four borders to check and drag, then keep or retake.
export function CornerConfirm({ photo, corners, found, title, discardLabel, applyLabel, onDiscard, onApply, onApplyAll, onClose }: {
  photo: Blob; corners: CornerPoints; found: boolean; title: string; discardLabel: string; applyLabel: string;
  onDiscard: () => void; onApply: (corners: CornerPoints, source: HTMLCanvasElement) => void;
  onApplyAll?: () => void; // several photos waiting: accept the found borders for all of them
  onClose: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<{ getCorners(): CornerPoints; setCorners(c: CornerPoints): boolean; source: HTMLCanvasElement } | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  useDialog(true, onClose, panelRef);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    let destroy: (() => void) | undefined;
    (async () => {
      const [{ createCornerEditor }, source] = await Promise.all([import('scanic'), decodeToCanvas(photo)]);
      if (cancelled) return;
      // The whole photo, its handles and the buttons must fit on a phone screen at once.
      host.style.maxWidth = `calc((100dvh - 15rem) * ${source.width / source.height})`;
      const editor = createCornerEditor({
        container: host, image: source, corners,
        magnifier: { enabled: true }, toolbar: { enabled: false }, theme: { accent: '#C8102E' },
      });
      editorRef.current = { getCorners: () => editor.getCorners(), setCorners: (c) => editor.setCorners(c), source };
      destroy = () => editor.destroy();
      setReady(true);
    })().catch(() => { if (!cancelled) setError('Could not show the borders. You can keep the page as it is.'); });
    return () => { cancelled = true; editorRef.current = null; destroy?.(); };
    // The photo decides when the editor is rebuilt; the corners are only its starting point.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photo]);

  const apply = () => {
    const editor = editorRef.current;
    if (editor) onApply(editor.getCorners(), editor.source);
    else onClose();
  };
  const plain = 'min-h-11 px-4 whitespace-nowrap rounded-full border border-white/40 text-sm text-white disabled:opacity-40';

  // Dark like the camera it follows.
  return createPortal(
    <div ref={panelRef} role="dialog" aria-modal="true" aria-label="Confirm borders" tabIndex={-1} className="fixed inset-0 z-[90] h-[100dvh] flex flex-col bg-black text-white focus:outline-none">
      <div className="flex items-center justify-between gap-2 px-4 py-2">
        <span className="font-display text-sm font-bold">{title}</span>
        <div className="flex gap-2">
          {onApplyAll && <button type="button" className={plain} onClick={onApplyAll}>Accept all</button>}
          <button type="button" className={plain} disabled={!ready}
            onClick={() => { const e = editorRef.current; if (e) e.setCorners(fullFrameCorners(e.source.width, e.source.height)); }}>
            Whole photo
          </button>
        </div>
      </div>
      <p className="px-4 pb-2 text-xs text-white/70" role="status">
        {error || (found ? 'Check the borders. Drag a corner to move it.' : 'No clear edges were found. Drag the corners onto the page.')}
      </p>
      <div className="flex-1 min-h-0 overflow-hidden flex items-center justify-center p-4">
        <div ref={hostRef} className="w-full" />
      </div>
      <div className="flex items-center justify-between gap-2 px-4 pt-2" style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }}>
        <button type="button" className={plain} onClick={onDiscard}>{discardLabel}</button>
        <button type="button" data-autofocus className="btn-primary !px-4 !py-2 min-h-11 whitespace-nowrap" disabled={!ready && !error} onClick={apply}>
          {applyLabel}
        </button>
      </div>
    </div>,
    document.body,
  );
}
