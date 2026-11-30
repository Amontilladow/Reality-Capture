import { useEffect, useRef, useState } from 'react';
import { Modal } from './Modal';

// "Take photo" beside every attach/upload control, so a person can shoot a
// photo there and then instead of only picking an existing file.
//
// Phones and tablets (coarse pointer): a hidden <input capture="environment">
// opens the device's own camera app, the best camera experience there. The
// regular upload control next to it has no `capture`, so the gallery/files
// choice stays available.
// Computers: browsers ignore `capture` and would just show a file dialog, so
// a small webcam window (getUserMedia) takes the photo instead.
// Either way the result reaches the caller as an ordinary image File, so it
// goes through the exact same upload path as a picked file.

function isTouchDevice(): boolean {
  try {
    return window.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

function photoName(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `photo-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.jpg`;
}

export function TakePhotoButton({
  onPhoto,
  disabled,
  className = 'btn-secondary !px-4 !py-2',
  label = 'Take photo',
}: {
  onPhoto: (file: File) => void;
  disabled?: boolean;
  className?: string;
  label?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [webcamOpen, setWebcamOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        className={className}
        disabled={disabled}
        onClick={() => (isTouchDevice() ? inputRef.current?.click() : setWebcamOpen(true))}
      >
        <span className="inline-flex items-center gap-2">
        <svg aria-hidden="true" viewBox="0 0 24 24" className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
          <circle cx="12" cy="13" r="3.5" />
        </svg>
        {label}
        </span>
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) onPhoto(file);
        }}
      />
      <WebcamModal
        open={webcamOpen}
        onClose={() => setWebcamOpen(false)}
        onPhoto={(file) => {
          setWebcamOpen(false);
          onPhoto(file);
        }}
      />
    </>
  );
}

function WebcamModal({ open, onClose, onPhoto }: { open: boolean; onClose: () => void; onPhoto: (file: File) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!open) return;
    let stream: MediaStream | null = null;
    let cancelled = false;
    setError('');
    setReady(false);
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('This browser cannot open a camera. Use Upload instead.');
      return;
    }
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then((s) => {
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = s;
        if (videoRef.current) {
          videoRef.current.srcObject = s;
          void videoRef.current.play().catch(() => undefined);
        }
      })
      .catch((err: unknown) => {
        const name = err instanceof DOMException ? err.name : '';
        setError(
          name === 'NotAllowedError'
            ? 'Camera access was blocked. Allow the camera for this site in your browser, or use Upload instead.'
            : name === 'NotFoundError'
              ? 'No camera was found on this device. Use Upload instead.'
              : 'The camera could not be opened. Use Upload instead.',
        );
      });
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [open]);

  function capture() {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d')?.drawImage(video, 0, 0);
    canvas.toBlob(
      (blob) => {
        if (blob) onPhoto(new File([blob], photoName(), { type: 'image/jpeg' }));
        else setError('The photo could not be taken. Try again.');
      },
      'image/jpeg',
      0.92,
    );
  }

  return (
    <Modal open={open} onClose={onClose} title="Take photo" wide>
      {error ? (
        <p className="text-sm text-ink-300">{error}</p>
      ) : (
        <div className="space-y-4">
          <video
            ref={videoRef}
            playsInline
            muted
            onLoadedData={() => setReady(true)}
            className="w-full rounded-xl bg-black aspect-video object-contain"
          />
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary !px-4 !py-2" onClick={onClose}>Cancel</button>
            <button type="button" className="btn-primary !px-4 !py-2" onClick={capture} disabled={!ready}>
              {ready ? 'Capture' : 'Starting camera…'}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
