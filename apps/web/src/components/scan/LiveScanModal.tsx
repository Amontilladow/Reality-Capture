import { useEffect, useRef, useState } from 'react';
import type { CornerPoints } from 'scanic';
import { Modal } from '../ui/Modal';
import { findPageInFrame, isSteady } from '../../lib/scanner/live';

// Camera view that finds the page as you point at it, draws its outline, and takes the picture when you tap the
// shutter, or by itself once the page has been held steady. Stays open for the next page until "Done".
const STEADY_MS = 1200;
const CAPTURE_GAP_MS = 1800;

export function LiveScanModal({ open, onClose, onCapture, pageCount }: {
  open: boolean; onClose: () => void; onCapture: (file: File) => void; pageCount: number;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  const [quad, setQuad] = useState<CornerPoints | null>(null);
  const [size, setSize] = useState({ w: 1, h: 1 });
  const [auto, setAuto] = useState(true);
  const [flash, setFlash] = useState(false);
  const autoRef = useRef(true);
  autoRef.current = auto;
  const onCaptureRef = useRef(onCapture);
  onCaptureRef.current = onCapture;
  const captureRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (!open) { setQuad(null); setError(''); return; }
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer = 0;
    const work = document.createElement('canvas');
    let anchor: CornerPoints | null = null; // where the page was when it last started to be held still
    let steadySince = 0;
    let lastShot = 0;
    let busy = false;

    captureRef.current = () => {
      const video = videoRef.current;
      if (!video || !video.videoWidth) return; // a tap always takes the picture, even mid-detection
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth; canvas.height = video.videoHeight;
      canvas.getContext('2d')?.drawImage(video, 0, 0);
      lastShot = Date.now(); steadySince = 0;
      setFlash(true); window.setTimeout(() => setFlash(false), 150);
      canvas.toBlob((blob) => {
        if (blob && !stopped) onCaptureRef.current(new File([blob], `scan-${Date.now()}.jpg`, { type: 'image/jpeg' }));
      }, 'image/jpeg', 0.92);
    };

    const tick = async () => {
      if (stopped) return;
      const video = videoRef.current;
      if (video && video.readyState >= 2 && !busy) {
        busy = true;
        try {
          const found = await findPageInFrame(video, work);
          if (stopped) return;
          setSize({ w: video.videoWidth, h: video.videoHeight });
          setQuad(found);
          const now = Date.now();
          // Compare with where the page was when stillness began (not with the previous frame), so a slow drift
          // adds up and is not mistaken for holding steady.
          if (found && anchor && isSteady(anchor, found, Math.max(video.videoWidth, video.videoHeight))) {
            if (!steadySince) steadySince = now;
            if (autoRef.current && now - steadySince >= STEADY_MS && now - lastShot >= CAPTURE_GAP_MS) { busy = false; captureRef.current(); }
          } else {
            steadySince = 0;
            anchor = found;
          }
        } catch {
          setQuad(null);
        } finally {
          busy = false;
        }
      }
      timer = window.setTimeout(() => void tick(), 220);
    };

    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) { setError('This browser cannot open the camera here. Use "Take photo" or "Upload photos" instead.'); return; }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false,
        });
        if (stopped) { stream.getTracks().forEach((t) => t.stop()); return; }
        const video = videoRef.current;
        if (video) { video.srcObject = stream; await video.play().catch(() => undefined); }
        void tick();
      } catch {
        setError('The camera is not available. Allow camera access, or use "Take photo" instead.');
      }
    })();
    return () => { stopped = true; window.clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, [open]);

  const points = quad
    ? [quad.topLeft, quad.topRight, quad.bottomRight, quad.bottomLeft].map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join(' ')
    : '';

  return (
    <Modal open={open} onClose={onClose} title="Scan pages" wide>
      <div className="space-y-4">
        {error ? <p className="text-xs text-danger" role="alert">{error}</p> : (
          <div className="relative bg-black">
            <video ref={videoRef} playsInline muted className="w-full max-h-[60vh] object-contain" aria-label="Camera view" />
            <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox={`0 0 ${size.w} ${size.h}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
              {quad && <polygon points={points} fill="rgba(34,197,94,0.18)" stroke="#22c55e" strokeWidth={Math.max(3, size.w / 200)} strokeLinejoin="round" />}
            </svg>
            {flash && <div className="absolute inset-0 bg-white/70" />}
          </div>
        )}
        <p className="text-xs text-ink-500" role="status">
          {quad ? (auto ? 'Page found. Hold steady and it will be taken for you.' : 'Page found. Tap the button to take it.') : 'Lay the page flat on a darker surface and point the camera at it.'}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn-primary" disabled={Boolean(error)} onClick={() => captureRef.current()}>Take page</button>
          <label className="flex items-center gap-2 text-xs text-ink-300">
            <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Take automatically
          </label>
          <span className="text-xs text-ink-500 ml-auto">{pageCount} {pageCount === 1 ? 'page' : 'pages'} so far</span>
          <button type="button" className="btn-secondary" onClick={onClose}>Done</button>
        </div>
      </div>
    </Modal>
  );
}
