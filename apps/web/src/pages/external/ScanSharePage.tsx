import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PageHeader } from '../../components/layout/PageHeader';
import { TakePhotoButton } from '../../components/ui/TakePhotoButton';
import { QrReaderModal } from '../../components/qr/QrReaderModal';
import { LiveScanModal, type LiveCapture } from '../../components/scan/LiveScanModal';
import { SCAN_FILTERS, type ScanFilter } from '../../lib/scanner/enhance';
import { buildJpegPdf } from '../../lib/scanner/pdf';
import { useNavigate } from 'react-router-dom';
import { shareHandoff } from '../../lib/share/handoff';
import {
  JPEG_QUALITY, canvasToBlob, cropToCanvas, decodeToCanvas, detectPage, renderPage,
  type CornerPoints,
} from '../../lib/scanner/pipeline';

// Scan & Share, part 1: a document scanner. Photos are straightened, cleaned up
// and combined into one PDF entirely in this browser tab; nothing is uploaded.

const MAX_PAGES = 50;
const PREVIEW_EDGE = 1100;
const THUMB_EDGE = 160;
const AUTO_INSET = 0.02; // trim the table edge off automatically detected pages

interface ScanPage {
  id: string;
  sourceBlob: Blob; // photo, scaled to a sensible size
  corners: CornerPoints;
  found: boolean; // false when the page edges could not be detected
  croppedBlob: Blob; // straightened page
  filter: ScanFilter;
  turns: number; // quarter turns clockwise
  thumb: string; // data URL of the current look
}

let nextId = 1;
const newId = () => `scan-${nextId++}`;

function safeFileName(raw: string): string {
  const base = raw.replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'Scan';
  return base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`;
}

function defaultName(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `Scan ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

async function thumbFor(blob: Blob, filter: ScanFilter, turns: number): Promise<string> {
  const canvas = await renderPage(blob, filter, turns, THUMB_EDGE);
  return canvas.toDataURL('image/jpeg', 0.7);
}

function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function scaleQuad(c: CornerPoints, kx: number, ky: number): CornerPoints {
  const m = (p: { x: number; y: number }) => ({ x: p.x * kx, y: p.y * ky });
  return { topLeft: m(c.topLeft), topRight: m(c.topRight), bottomRight: m(c.bottomRight), bottomLeft: m(c.bottomLeft) };
}

export default function ScanSharePage() {
  const navigate = useNavigate();
  const [pages, setPages] = useState<ScanPage[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [working, setWorking] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [fileName, setFileName] = useState(defaultName);
  const [editingId, setEditingId] = useState<string | null>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const [readerOpen, setReaderOpen] = useState(false);
  const [liveOpen, setLiveOpen] = useState(false);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const pagesLenRef = useRef(0);
  const inFlightRef = useRef(0); // photos still being added, so quick captures respect the page limit
  const addFilesRef = useRef<(files: File[], live?: LiveCapture) => Promise<void>>(async () => undefined);
  const previewRef = useRef<HTMLCanvasElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);

  const selected = useMemo(() => pages.find((p) => p.id === selectedId) ?? null, [pages, selectedId]);
  const editing = useMemo(() => pages.find((p) => p.id === editingId) ?? null, [pages, editingId]);

  const update = useCallback((id: string, patch: Partial<ScanPage>) => {
    setPages((list) => list.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  }, []);

  // Refresh a page's thumbnail, but only if the page still has the look and rotation it was rendered with
  // (a slower, older render must never overwrite a newer one).
  const refreshThumb = useCallback((page: ScanPage, filter: ScanFilter, turns: number, croppedBlob: Blob = page.croppedBlob) => {
    void thumbFor(croppedBlob, filter, turns).then((thumb) => {
      setPages((list) => list.map((p) => (p.id === page.id && p.filter === filter && p.turns === turns && p.croppedBlob === croppedBlob ? { ...p, thumb } : p)));
    });
  }, []);

  const addFiles = useCallback(async (files: File[], live?: LiveCapture) => {
    setError('');
    setNotice('');
    const images = files.filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name));
    if (images.length === 0) {
      setError('Choose photos (JPG, PNG or WebP).');
      return;
    }
    const room = MAX_PAGES - pagesLenRef.current - inFlightRef.current;
    if (room <= 0) {
      setError(`A scan can hold up to ${MAX_PAGES} pages. Download this PDF, then start a new one.`);
      return;
    }
    const batch = images.slice(0, room);
    inFlightRef.current += batch.length;
    const added: ScanPage[] = [];
    let missed = 0;
    try {
      for (let i = 0; i < batch.length; i++) {
        setWorking(`Straightening page ${i + 1} of ${batch.length}`);
        const source = await decodeToCanvas(batch[i]);
        // A live capture already has the outline the person saw and locked; use it instead of looking again.
        const detected = live?.corners ? { corners: scaleQuad(live.corners, source.width / live.frameWidth, source.height / live.frameHeight), found: true } : await detectPage(source);
        const cropped = await cropToCanvas(source, detected.corners, detected.found && !live?.corners ? AUTO_INSET : 0);
        const sourceBlob = await canvasToBlob(source);
        const croppedBlob = await canvasToBlob(cropped);
        const filter: ScanFilter = 'auto';
        added.push({
          id: newId(), sourceBlob, corners: detected.corners, found: detected.found, croppedBlob, filter, turns: 0,
          thumb: await thumbFor(croppedBlob, filter, 0),
        });
        if (!detected.found) missed++;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read that photo.');
    } finally {
      setWorking('');
      inFlightRef.current -= batch.length;
    }
    if (added.length > 0) {
      pagesLenRef.current += added.length; // counted now; the next render sets it from the real list
      setPages((list) => [...list, ...added]);
      setSelectedId(added[added.length - 1].id);
    }
    const parts: string[] = [];
    if (images.length > batch.length) parts.push(`Only the first ${batch.length} photos were added (limit ${MAX_PAGES} pages).`);
    if (missed > 0) parts.push(`${missed} page${missed === 1 ? '' : 's'} had no clear edges, so the whole photo is used. Use Adjust corners to crop.`);
    if (parts.length > 0) setNotice(parts.join(' '));
  }, []);

  addFilesRef.current = addFiles;
  pagesLenRef.current = pages.length;

  // Live preview of the selected page.
  useEffect(() => {
    const canvas = previewRef.current;
    if (!selected || !canvas) return;
    let cancelled = false;
    renderPage(selected.croppedBlob, selected.filter, selected.turns, PREVIEW_EDGE)
      .then((rendered) => {
        if (cancelled) return;
        canvas.width = rendered.width;
        canvas.height = rendered.height;
        canvas.getContext('2d')?.drawImage(rendered, 0, 0);
      })
      .catch(() => {
        if (!cancelled) setError('Could not show this page.');
      });
    return () => { cancelled = true; };
  }, [selected, editingId]);

  // Corner editor: drag the four corners over the original photo.
  useEffect(() => {
    const host = editorRef.current;
    if (!editing || !host) return;
    let cancelled = false;
    let destroy: (() => void) | undefined;
    (async () => {
      const [{ createCornerEditor }, source] = await Promise.all([import('scanic'), decodeToCanvas(editing.sourceBlob)]);
      if (cancelled) return;
      const editor = createCornerEditor({
        container: host,
        image: source,
        corners: editing.corners,
        magnifier: { enabled: true },
        nudges: { enabled: true, steps: [1, 10] },
        theme: { accent: '#2563eb' },
        onCancel: () => setEditingId(null),
        onConfirm: async (corners) => {
          try {
            setWorking('Applying corners');
            const cropped = await cropToCanvas(source, corners);
            const croppedBlob = await canvasToBlob(cropped);
            update(editing.id, { corners, croppedBlob, found: true, thumb: await thumbFor(croppedBlob, editing.filter, editing.turns) });
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not apply those corners.');
          } finally {
            setWorking('');
            setEditingId(null);
          }
        },
      });
      destroy = () => editor.destroy();
    })().catch(() => {
      setError('Could not open the corner editor.');
      setEditingId(null);
    });
    return () => {
      cancelled = true;
      destroy?.();
    };
  }, [editing, update]);

  const setFilter = (filter: ScanFilter) => {
    if (!selected) return;
    update(selected.id, { filter });
    refreshThumb(selected, filter, selected.turns);
  };

  const rotate = (delta: number) => {
    if (!selected) return;
    const turns = (selected.turns + delta + 4) % 4;
    update(selected.id, { turns });
    refreshThumb(selected, selected.filter, turns);
  };

  const move = (delta: number) => {
    if (!selected) return;
    setPages((list) => {
      const from = list.findIndex((p) => p.id === selected.id);
      const to = from + delta;
      if (from < 0 || to < 0 || to >= list.length) return list;
      const next = list.slice();
      next.splice(to, 0, next.splice(from, 1)[0]);
      return next;
    });
  };

  const remove = () => {
    if (!selected) return;
    const index = pages.findIndex((p) => p.id === selected.id);
    const rest = pages.filter((p) => p.id !== selected.id);
    setPages(rest);
    setSelectedId(rest[Math.min(index, rest.length - 1)]?.id ?? null);
  };

  const applyFilterToAll = () => {
    if (!selected) return;
    const { filter } = selected;
    setPages((list) => list.map((p) => ({ ...p, filter })));
    pages.forEach((p) => refreshThumb(p, filter, p.turns));
  };

  // share: false downloads the PDF; true hands it to M4OS Share, which makes
  // a link and a QR code for it (user test 19 Dec 2026: the "Share" in the
  // name had no step behind it).
  const exportPdf = async (share = false) => {
    setError('');
    setNotice('');
    try {
      const out: { jpeg: Uint8Array; width: number; height: number }[] = [];
      for (let i = 0; i < pages.length; i++) {
        setWorking(`Building PDF: page ${i + 1} of ${pages.length}`);
        const p = pages[i];
        const canvas = await renderPage(p.croppedBlob, p.filter, p.turns);
        const blob = await canvasToBlob(canvas, JPEG_QUALITY);
        out.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height });
      }
      const name = safeFileName(fileName);
      const pdf = buildJpegPdf(out, { title: name.replace(/\.pdf$/i, '') });
      if (share) {
        shareHandoff.put([new File([pdf as BlobPart], name, { type: 'application/pdf' })]);
        navigate('/projects/share');
        return;
      }
      download(new Blob([pdf as BlobPart], { type: 'application/pdf' }), name);
      setNotice(`${name} downloaded (${out.length} page${out.length === 1 ? '' : 's'}, ${(pdf.length / 1_048_576).toFixed(1)} MB).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not build the PDF.');
    } finally {
      setWorking('');
    }
  };

  const busy = working !== '';

  return (
    <div>
      <PageHeader
        title="Scan & Share"
        subtitle="Photos become a clean PDF, to download or share as a link and QR code"
        actions={pages.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => void exportPdf()}>
              Download PDF ({pages.length})
            </button>
            <button type="button" className="btn-primary" disabled={busy} onClick={() => void exportPdf(true)}>
              Share as a link
            </button>
          </div>
        ) : undefined}
      />
      <div className="p-4 sm:p-6 space-y-4">
        <div className="panel p-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn-primary !px-4 !py-2" disabled={busy || !!editing} onClick={() => setLiveOpen(true)}>
              Live scan
            </button>
            <TakePhotoButton disabled={busy || !!editing} onPhoto={(file) => void addFiles([file])} label="Take photo" />
            <button type="button" className="btn-secondary !px-4 !py-2" disabled={busy || !!editing} onClick={() => uploadRef.current?.click()}>
              Upload photos
            </button>
            <button type="button" className="btn-secondary !px-4 !py-2" disabled={busy || !!editing} onClick={() => setReaderOpen(true)}>
              Read QR code
            </button>
            <input
              ref={uploadRef} type="file" accept="image/*" multiple className="hidden" aria-label="Upload photos to scan"
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = '';
                if (files.length > 0) void addFiles(files);
              }}
            />
            <span className="text-xs text-ink-500">Lay the page flat in good light. Add as many pages as you need.</span>
          </div>
          {working && <p className="text-xs text-ink-300" role="status">{working}…</p>}
          {error && <p className="text-xs text-danger" role="alert">{error}</p>}
          {notice && !error && <p className="text-xs text-ink-300" role="status">{notice}</p>}
        </div>

        {pages.length === 0 && !working && (
          <div className="panel p-6 text-sm text-ink-300 space-y-2">
            <p className="font-medium text-ink-100">No pages yet</p>
            <p className="text-xs text-ink-500">
              Photos are processed on this device and are not uploaded unless you choose Share as a link. Take a photo of a drawing, form or letter, or upload photos from your gallery. M4OS finds the page edges, straightens it,
              removes shadows and lets you pick a look: Auto, Colour, Grey or Black &amp; white.
            </p>
          </div>
        )}

        {selected && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 panel p-4 space-y-2">
              {editing ? (
                <div className="space-y-2">
                  <p className="text-xs text-ink-300">Drag the four corners to the corners of the page, then tap the tick to apply (the cross cancels).</p>
                  <div ref={editorRef} className="w-full" />
                </div>
              ) : (
                <div className="flex justify-center bg-base-900 p-2">
                  <canvas ref={previewRef} className="max-w-full h-auto max-h-[70vh]" aria-label={`Page ${pages.indexOf(selected) + 1} preview`} />
                </div>
              )}
            </div>
            <div className="panel p-4 space-y-4">
              <div className="space-y-2">
                <div className="font-display text-sm font-bold text-ink-100">Look</div>
                <div className="flex flex-wrap gap-2">
                  {SCAN_FILTERS.map((f) => (
                    <button
                      key={f.id} type="button" title={f.hint} aria-pressed={selected.filter === f.id}
                      className={selected.filter === f.id ? 'btn-primary !px-4 !py-2' : 'btn-secondary !px-4 !py-2'}
                      disabled={busy || !!editing} onClick={() => setFilter(f.id)}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                {pages.length > 1 && (
                  <button type="button" className="btn-ghost !px-2 !py-2 text-xs" disabled={busy || !!editing} onClick={applyFilterToAll}>
                    Use this look for all pages
                  </button>
                )}
              </div>
              <div className="space-y-2">
                <div className="font-display text-sm font-bold text-ink-100">Page</div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn-secondary !px-4 !py-2" disabled={busy || !!editing} onClick={() => rotate(-1)}>Rotate left</button>
                  <button type="button" className="btn-secondary !px-4 !py-2" disabled={busy || !!editing} onClick={() => rotate(1)}>Rotate right</button>
                  <button type="button" className="btn-secondary !px-4 !py-2" disabled={busy || !!editing} onClick={() => setEditingId(selected.id)}>Adjust corners</button>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn-secondary !px-4 !py-2" disabled={busy || !!editing || pages[0]?.id === selected.id} onClick={() => move(-1)}>Move earlier</button>
                  <button type="button" className="btn-secondary !px-4 !py-2" disabled={busy || !!editing || pages[pages.length - 1]?.id === selected.id} onClick={() => move(1)}>Move later</button>
                  <button type="button" className="btn-danger !px-4 !py-2" disabled={busy || !!editing} onClick={remove}>Delete page</button>
                </div>
                {!selected.found && !editing && (
                  <p className="text-xs text-warn">Page edges were not found on this photo. Use Adjust corners to crop it.</p>
                )}
              </div>
              <label className="block text-xs text-ink-500 space-y-2">
                File name
                <input className="field-input text-xs !py-2" value={fileName} maxLength={80} onChange={(e) => setFileName(e.target.value)} />
              </label>
            </div>
          </div>
        )}

        {pages.length > 0 && (
          <div className="panel p-4 space-y-2">
            <div className="text-xs text-ink-500">{pages.length} page{pages.length === 1 ? '' : 's'}. Tap a page to edit it.</div>
            <div className="flex gap-2 overflow-x-auto pb-2">
              {pages.map((p, i) => (
                <button
                  key={p.id} type="button" onClick={() => !editing && setSelectedId(p.id)} aria-label={`Page ${i + 1}`}
                  aria-current={p.id === selectedId}
                  className={`shrink-0 border ${p.id === selectedId ? 'border-blueprint' : 'border-base-600'} bg-base-900 p-2`}
                >
                  <img src={p.thumb} alt="" className="h-24 w-auto" />
                  <span className="block text-xs text-ink-500 mt-2">{i + 1}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      <LiveScanModal
        open={liveOpen} onClose={() => setLiveOpen(false)} pageCount={pages.length}
        onCapture={(shot) => { queue.current = queue.current.then(() => addFilesRef.current([shot.file], shot)).catch(() => undefined); }}
      />
      <QrReaderModal open={readerOpen} onClose={() => setReaderOpen(false)} />
    </div>
  );
}
