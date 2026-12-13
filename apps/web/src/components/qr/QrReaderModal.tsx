import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Modal } from '../ui/Modal';
import { classifyQrText, readQr, readQrFromFile, type QrReading } from '../../lib/qr-reader';
import { showToast } from '../../store/toast.store';

// "Read QR code": the camera looks for a code and, when it finds one, shows what it says. A share link from this
// site opens straight away; anything else is shown first and only opened when the person taps it.
export function QrReaderModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const videoRef = useRef<HTMLVideoElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [result, setResult] = useState<QrReading | null>(null);

  const [hint, setHint] = useState(false);
  // The parent passes a new onClose on every render; keep it in a ref so the camera is not restarted each time.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  // One code is acted on once, even if the camera and a chosen photo both find one at the same moment.
  const handled = useRef(false);

  const handle = useCallback((text: string) => {
    if (handled.current) return;
    handled.current = true;
    const reading = classifyQrText(text, window.location.origin);
    if (reading.kind === 'm4os') { onCloseRef.current(); navigate(reading.path); return; }
    setResult(reading);
  }, [navigate]);

  useEffect(() => {
    if (!open || result) return;
    setError(''); setHint(false); handled.current = false;
    let stopped = false;
    const hintTimer = window.setTimeout(() => setHint(true), 15_000);
    let stream: MediaStream | null = null;
    let timer = 0;
    const loop = async () => {
      const video = videoRef.current;
      if (stopped) return;
      if (video && video.readyState >= 2) {
        const text = await readQr(video).catch(() => null);
        if (text && !stopped) { handle(text); return; }
      }
      timer = window.setTimeout(() => void loop(), 250);
    };
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) { setError('This browser cannot open the camera here. Use "Choose a photo" instead.'); return; }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
        if (stopped) { stream.getTracks().forEach((t) => t.stop()); return; }
        const video = videoRef.current;
        if (video) { video.srcObject = stream; await video.play().catch(() => undefined); }
        void loop();
      } catch {
        setError('The camera is not available. Allow camera access, or use "Choose a photo" instead.');
      }
    })();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.clearTimeout(hintTimer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [open, result, handle]);

  useEffect(() => { if (!open) { setResult(null); setError(''); } }, [open]);

  const fromPhoto = async (file: File) => {
    try {
      const text = await readQrFromFile(file);
      if (text) handle(text); else showToast('No QR code found in that photo.', 'danger');
    } catch {
      showToast('Could not read that photo.', 'danger');
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Read QR code">
      <div className="space-y-4">
        {!result && (
          <>
            {!error && <video ref={videoRef} playsInline muted className="w-full max-h-96 bg-black object-cover" aria-label="Camera view" />}
            {error && <p className="text-xs text-danger" role="alert">{error}</p>}
            <p className="text-xs text-ink-500">Hold the code inside the picture. M4OS share links open straight away.</p>
            {hint && !error && <p className="text-xs text-warn" role="status">Nothing found yet. Move closer, keep it steady in good light, or use "Choose a photo".</p>}
            <button type="button" className="btn-secondary" onClick={() => fileRef.current?.click()}>Choose a photo</button>
            <input
              ref={fileRef} type="file" accept="image/*" className="hidden" aria-label="Choose a photo of a QR code"
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void fromPhoto(f); }}
            />
          </>
        )}
        {result?.kind === 'link' && (
          <div className="space-y-4">
            <p className="text-xs text-warn">This code points outside M4OS. Check the address before you open it.</p>
            <div className="field-input text-xs !py-2 break-all select-all">{result.url}</div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-primary" onClick={() => window.open(result.url, '_blank', 'noopener,noreferrer')}>Open link</button>
              <button type="button" className="btn-secondary" onClick={() => { handled.current = false; setResult(null); }}>Scan again</button>
            </div>
          </div>
        )}
        {result?.kind === 'text' && (
          <div className="space-y-4">
            <div className="field-input text-xs !py-2 break-words whitespace-pre-wrap select-all">{result.text}</div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-primary" onClick={() => { void Promise.resolve(navigator.clipboard?.writeText(result.text)).then(() => showToast('Copied', 'success'), () => showToast('Could not copy', 'danger')); }}>Copy</button>
              <button type="button" className="btn-secondary" onClick={() => { handled.current = false; setResult(null); }}>Scan again</button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
