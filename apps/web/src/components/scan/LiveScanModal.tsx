import { useEffect, useRef, useState } from 'react';
import type { CornerPoints } from 'scanic';
import { Modal } from '../ui/Modal';
import { findPageInFrame, isSteady } from '../../lib/scanner/live';

// Camera view that finds the page as you point at it, draws its outline, and takes the picture when you tap the
// shutter, or by itself once the page has been held steady. Stays open for the next page until "Done".
const STEADY_MS = 1200;
const CAPTURE_GAP_MS = 1800;
const HOLD_MS = 700; // how long the outline stays after a frame that finds nothing

function blend(a: CornerPoints, b: CornerPoints, t: number): CornerPoints {
  const m = (p: { x: number; y: number }, q: { x: number; y: number }) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
  return { topLeft: m(a.topLeft, b.topLeft), topRight: m(a.topRight, b.topRight), bottomRight: m(a.bottomRight, b.bottomRight), bottomLeft: m(a.bottomLeft, b.bottomLeft) };
}

export interface LiveCapture { file: File; corners: CornerPoints | null; frameWidth: number; frameHeight: number }

export function LiveScanModal({ open, onClose, onCapture, pageCount }: {
  open: boolean; onClose: () => void; onCapture: (shot: LiveCapture) => void; pageCount: number;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  const [quad, setQuad] = useState<CornerPoints | null>(null);
  const [size, setSize] = useState({ w: 1, h: 1 });
  const [auto, setAuto] = useState(false); // off until chosen: taking pages by itself surprised people
  const [locked, setLocked] = useState(false);
  const lockedRef = useRef(false);
  lockedRef.current = locked;
  const shownRef = useRef<CornerPoints | null>(null);
  const shownAtRef = useRef(0); // when the shown outline was detected
  const freshRef = useRef(false); // the shown outline was detected in the latest frame
  const [flash, setFlash] = useState(false);
  const autoRef = useRef(true);
  autoRef.current = auto;
  const onCaptureRef = useRef(onCapture);
  onCaptureRef.current = onCapture;
  const captureRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    shownRef.current = null; freshRef.current = false; // never carry an outline from an earlier session
    if (!open) { setQuad(null); setError(''); setLocked(false); return; }
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer = 0;
    const work = document.createElement('canvas');
    let smoothed: CornerPoints | null = null;
    let sightings = 0;
    let wasShown = false; // an outline is currently on screen
    let lastSeen = 0;
    let anchor: CornerPoints | null = null; // where the page was when it last started to be held still
    let steadySince = 0;
    let rearmed = true; // after a capture the page must move (or leave) before the next automatic one
    let lastShot = 0;
    let busy = false;

    captureRef.current = () => {
      const video = videoRef.current;
      if (!video || !video.videoWidth) return; // a tap always takes the picture, even mid-detection
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth; canvas.height = video.videoHeight;
      canvas.getContext('2d')?.drawImage(video, 0, 0);
      lastShot = Date.now(); steadySince = 0; rearmed = false;
      // Outline at the moment of the tap. A held (not just detected) outline may be stale, so it is used only when locked.
      const corners = lockedRef.current || (freshRef.current && Date.now() - shownAtRef.current < 500) ? shownRef.current : null;
      setFlash(true); window.setTimeout(() => setFlash(false), 150);
      canvas.toBlob((blob) => {
        if (blob && !stopped) onCaptureRef.current({ file: new File([blob], `scan-${Date.now()}.jpg`, { type: 'image/jpeg' }), corners, frameWidth: canvas.width, frameHeight: canvas.height });
      }, 'image/jpeg', 0.92);
    };

    const tick = async () => {
      if (stopped) return;
      if (lockedRef.current) { steadySince = 0; anchor = null; } // after unlocking the page must be held steady again
      const video = videoRef.current;
      if (video && video.readyState >= 2 && !busy && !lockedRef.current) { // locked: the outline is kept exactly as it is
        busy = true;
        try {
          const raw = await findPageInFrame(video, work);
          if (stopped) return;
          if (lockedRef.current) throw new Error('locked'); // locked while this ran: drop the result, keep the locked outline
          setSize({ w: video.videoWidth, h: video.videoHeight });
          const now = Date.now();
          // Steadier outline: show it only after two sightings in a row, smooth its movement, and keep the last one
          // for a moment when a frame misses, so it does not flicker or jump.
          let found: CornerPoints | null = null;
          let fresh = false; // seen in this very frame
          if (raw) {
            sightings += 1;
            lastSeen = now;
            found = smoothed && isSteady(smoothed, raw, Math.max(video.videoWidth, video.videoHeight), 0.12) ? blend(smoothed, raw, 0.5) : raw;
            smoothed = found;
            if (sightings < 2 && !wasShown) found = null; else fresh = true;
          } else {
            const confirmed = wasShown; // an outline never shown is not held either
            sightings = 0;
            if (smoothed && confirmed && now - lastSeen < HOLD_MS) found = smoothed; else if (!smoothed || now - lastSeen >= HOLD_MS) smoothed = null;
          }
          wasShown = !!found;
          shownRef.current = found; freshRef.current = fresh; if (fresh) shownAtRef.current = now;
          setQuad(found);
          // Compare with where the page was when stillness began (not with the previous frame), so a slow drift
          // adds up and is not mistaken for holding steady.
          if (found && fresh && anchor && isSteady(anchor, found, Math.max(video.videoWidth, video.videoHeight))) {
            if (!steadySince) steadySince = now;
            if (autoRef.current && rearmed && now - steadySince >= STEADY_MS && now - lastShot >= CAPTURE_GAP_MS) { busy = false; captureRef.current(); }
          } else {
            steadySince = 0;
            anchor = found;
            rearmed = true;
          }
        } catch {
          if (!lockedRef.current) { shownRef.current = null; freshRef.current = false; setQuad(null); }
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
    return () => { stopped = true; shownRef.current = null; freshRef.current = false; window.clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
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
          {locked ? 'Outline locked. Tap "Take page"; the page is cut out along this outline.' : quad ? (auto ? 'Page found. Hold steady and it will be taken for you.' : 'Page found. Tap "Take page"; use "Lock outline" to hold it still.') : 'Lay the page flat on a darker surface and point the camera at it.'}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn-primary" disabled={Boolean(error)} onClick={() => captureRef.current()}>Take page</button>
          <label className="flex items-center gap-2 text-xs text-ink-300">
            <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Take automatically
          </label>
          <button type="button" className="btn-secondary" disabled={Boolean(error) || (!locked && !quad)} aria-pressed={locked} onClick={() => setLocked((v) => !v)}>
            {locked ? 'Unlock outline' : 'Lock outline'}
          </button>
          <span className="text-xs text-ink-500 ml-auto">{pageCount} {pageCount === 1 ? 'page' : 'pages'} so far</span>
          <button type="button" className="btn-secondary" onClick={onClose}>Done</button>
        </div>
      </div>
    </Modal>
  );
}
