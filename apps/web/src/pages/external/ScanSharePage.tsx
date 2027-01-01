import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PageHeader } from '../../components/layout/PageHeader';
import { TakePhotoButton } from '../../components/ui/TakePhotoButton';
import { QrReaderModal } from '../../components/qr/QrReaderModal';
import { LiveScanModal, type LiveCapture } from '../../components/scan/LiveScanModal';
import { SCAN_FILTERS, type ScanFilter } from '../../lib/scanner/enhance';
import { PageStrip } from '../../components/scan/PageStrip';
import { RegisterSiteDrawingModal } from '../../components/site-drawings/RegisterSiteDrawingModal';
import { Listbox } from '../../components/ui/Listbox';
import { Alert } from '../../components/ui/Alert';
import { useDocumentPermissions } from '../../lib/hooks/use-document-permissions';
import { EXPORT_QUALITIES, exportImages, exportPdf, type ExportQuality, type ReadPage } from '../../lib/scanner/export';
import { OCR_LANGUAGES, createOcrEngine, type OcrEngine, type OcrLanguage } from '../../lib/scanner/ocr';
import type { PdfWord } from '../../lib/scanner/pdf';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { shareHandoff } from '../../lib/share/handoff';
import {
  canvasToBlob, cropToCanvas, decodeToCanvas, detectPage, renderPage,
  type CornerPoints,
} from '../../lib/scanner/pipeline';

// M4OS Scan: a document scanner. Photos are straightened, cleaned up, read (OCR, English and Arabic) and combined
// into a searchable PDF or images entirely in this browser tab. Nothing leaves the device until the person saves it to
// the Projects Documents Hub (the ordinary registration form, so its permissions, numbering and audit apply) or shares it.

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

function safeBaseName(raw: string): string {
  // \p{M} keeps Arabic vowel marks.
  return raw.replace(/[^\p{L}\p{M}\p{N} ._-]/gu, '').trim().replace(/\.(pdf|jpe?g|zip)$/i, '') || 'Scan';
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

const PREFS_KEY = 'm4os.scan.prefs';
interface Prefs { quality: ExportQuality; ocr: boolean; language: OcrLanguage }
function loadPrefs(): Prefs {
  const prefs: Prefs = { quality: 'standard', ocr: true, language: 'eng+ara' };
  try {
    // Only values this version knows: anything else would break every export until the browser data is cleared.
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<Prefs>;
    return {
      quality: EXPORT_QUALITIES.find((q) => q.id === saved.quality)?.id ?? prefs.quality,
      ocr: typeof saved.ocr === 'boolean' ? saved.ocr : prefs.ocr,
      language: OCR_LANGUAGES.find((l) => l.id === saved.language)?.id ?? prefs.language,
    };
  } catch {
    return prefs;
  }
}

class Cancelled extends Error {}

function scaleQuad(c: CornerPoints, kx: number, ky: number): CornerPoints {
  const m = (p: { x: number; y: number }) => ({ x: p.x * kx, y: p.y * ky });
  return { topLeft: m(c.topLeft), topRight: m(c.topRight), bottomRight: m(c.bottomRight), bottomLeft: m(c.bottomLeft) };
}

export default function ScanSharePage() {
  const navigate = useNavigate();
  const { projectId } = useParams<{ projectId: string }>();
  const can = useDocumentPermissions(projectId);
  const [prefs, setPrefs] = useState(loadPrefs);
  const [hubFile, setHubFile] = useState<File | null>(null);
  const [saved, setSaved] = useState(false); // the current pages have been saved or downloaded
  const [reading, setReading] = useState(false);
  const [filed, setFiled] = useState(false); // just saved to the Documents Hub
  const engine = useRef<{ language: OcrLanguage; engine: Promise<OcrEngine> } | null>(null);
  const cancelRef = useRef<(() => void) | null>(null);
  // What OCR already read, so saving and then downloading does not read every page twice.
  const readCache = useRef(new WeakMap<Blob, { key: string; words: PdfWord[] }>());

  const setPref = (patch: Partial<Prefs>) => setPrefs((p) => {
    const next = { ...p, ...patch };
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(next)); } catch { /* private window: not remembered */ }
    return next;
  });

  const closeEngine = useCallback(() => {
    void engine.current?.engine.then((e) => e.close()).catch(() => undefined);
    engine.current = null;
  }, []);
  useEffect(() => () => { cancelRef.current?.(); closeEngine(); }, [closeEngine]);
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
      setError(`A scan can hold up to ${MAX_PAGES} pages. Save or download this one, then start a new one.`);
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
      // The whole page, its handles and the tick must fit on a phone screen at once.
      host.style.maxWidth = `calc((100dvh - 16rem) * ${source.width / source.height})`;
      host.style.marginInline = 'auto';
      const editor = createCornerEditor({
        container: host,
        image: source,
        corners: editing.corners,
        magnifier: { enabled: true },
        nudges: { enabled: true, steps: [1, 10] },
        theme: { accent: '#C8102E' },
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
      host.parentElement?.scrollIntoView?.({ block: 'start' });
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

  const reorder = useCallback((from: number, to: number) => {
    setPages((list) => {
      if (from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
      const next = list.slice();
      next.splice(to, 0, next.splice(from, 1)[0]);
      return next;
    });
  }, []);

  const move = (delta: number) => {
    const from = pages.findIndex((p) => p.id === selectedId);
    reorder(from, from + delta);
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

  // Leaving or reloading the tab would lose unsaved pages.
  useEffect(() => setSaved(false), [pages]);
  useEffect(() => {
    if (pages.length === 0 || saved) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [pages.length, saved]);

  // The words of each page for the PDF's text layer. Cancel has to win even while Tesseract is busy or still
  // downloading, so every wait races against it.
  const ocrReader = (cancelled: Promise<never>): ReadPage => async (canvas, index) => {
    const page = pages[index];
    const key = [page.filter, page.turns, prefs.quality, prefs.language].join('|');
    const known = readCache.current.get(page.croppedBlob);
    if (known?.key === key) return known.words;
    setReading(true);
    const label = `Reading text: page ${index + 1} of ${pages.length}`;
    setWorking(engine.current ? label : 'Getting text reading ready (a few MB the first time)');
    if (engine.current?.language !== prefs.language) {
      closeEngine();
      engine.current = { language: prefs.language, engine: createOcrEngine(prefs.language) };
    }
    const ocr = await Promise.race([engine.current.engine, cancelled]);
    setWorking(label);
    const words = await Promise.race([ocr.read(canvas, (f) => setWorking(`${label} (${Math.round(f * 100)}%)`)), cancelled]);
    readCache.current.set(page.croppedBlob, { key, words });
    return words;
  };

  const run = async (job: (cancelled: Promise<never>) => Promise<void>) => {
    setError('');
    setNotice('');
    setFiled(false);
    const cancelled = new Promise<never>((_, reject) => { cancelRef.current = () => reject(new Cancelled()); });
    cancelled.catch(() => undefined);
    try {
      await job(cancelled);
    } catch (err) {
      closeEngine(); // a stuck or broken engine is replaced on the next try
      if (err instanceof Cancelled) setNotice('Cancelled. Your pages are still here.');
      else setError(err instanceof Error && err.message ? err.message : 'Could not build the file. Check your connection, or turn off "Make text searchable".');
    } finally {
      cancelRef.current = null;
      setReading(false);
      setWorking('');
    }
  };

  const makePdf = async (cancelled: Promise<never>): Promise<File> => {
    const base = safeBaseName(fileName);
    const pdf = await exportPdf(pages, {
      title: base,
      quality: prefs.quality,
      read: prefs.ocr ? ocrReader(cancelled) : undefined,
      onPage: (i) => setWorking(`Building PDF: page ${i + 1} of ${pages.length}`),
    });
    return new File([pdf as BlobPart], `${base}.pdf`, { type: 'application/pdf' });
  };

  const describe = (file: File) => `${file.name} downloaded (${pages.length} page${pages.length === 1 ? '' : 's'}, ${(file.size / 1_048_576).toFixed(1)} MB).`;

  const downloadPdf = () => run(async (cancelled) => {
    const file = await makePdf(cancelled);
    download(file, file.name);
    setSaved(true);
    setNotice(describe(file));
  });

  const downloadImages = () => run(async () => {
    const file = await exportImages(pages, safeBaseName(fileName), prefs.quality, (i) => setWorking(`Preparing image ${i + 1} of ${pages.length}`));
    download(file, file.name);
    setSaved(true);
    setNotice(describe(file));
  });

  // Hands the PDF to M4OS Share, which makes a link and a QR code for it.
  const shareAsLink = () => run(async (cancelled) => {
    shareHandoff.put([await makePdf(cancelled)]);
    navigate('/projects/share');
  });

  const saveToHub = () => run(async (cancelled) => {
    setHubFile(await makePdf(cancelled));
  });

  const busy = working !== '';

  const locked = busy || !!editing;
  const canSave = Boolean(projectId) && can.add;
  const tool = 'btn-secondary !px-4 !py-2';

  return (
    <div>
      <PageHeader title="M4OS Scan" subtitle="Scan paper into a searchable PDF, then file it in the project or share it" />
      <div className="p-4 sm:p-6 space-y-4">
        <div className="panel p-4 space-y-2">
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2">
            <button type="button" className={`${pages.length > 0 ? 'btn-secondary' : 'btn-primary'} col-span-2 !px-4 !py-2 min-h-11`} disabled={locked} onClick={() => setLiveOpen(true)}>
              Scan with camera
            </button>
            <TakePhotoButton disabled={locked} onPhoto={(file) => void addFiles([file])} label="Take photo" />
            <button type="button" className={tool} disabled={locked} onClick={() => uploadRef.current?.click()}>Upload photos</button>
            <button type="button" className={`${tool} col-span-2`} disabled={locked} onClick={() => setReaderOpen(true)}>Read QR code</button>
            <input
              ref={uploadRef} type="file" accept="image/*" multiple className="hidden" aria-label="Upload photos to scan"
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = '';
                if (files.length > 0) void addFiles(files);
              }}
            />
          </div>
          {working && (
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm text-ink-300" role="status">{working}…</p>
              {reading && <button type="button" className="btn-ghost !px-4 !py-2" onClick={() => cancelRef.current?.()}>Cancel</button>}
            </div>
          )}
          {error && <p className="text-sm text-danger" role="alert">{error}</p>}
          {notice && !error && <p className="text-sm text-ink-300" role="status">{notice}</p>}
        </div>

        {pages.length === 0 && !working && (
          <div className="panel p-6 space-y-2">
            <p className="font-medium text-ink-100">No pages yet</p>
            <p className="text-sm text-ink-500">
              Point the camera at a drawing, form or letter, or choose photos from your gallery. M4OS finds the page edges, straightens it,
              removes shadows and reads English and Arabic text. Everything happens on this device; nothing is uploaded until you save or share it.
            </p>
          </div>
        )}

        {selected && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
            <div className="lg:col-span-2 space-y-4 min-w-0">
              <div className="panel p-4 space-y-4">
                {editing ? (
                  <div className="space-y-2 scroll-mt-16">
                    <p className="text-sm text-ink-300">Drag the four corners to the corners of the page, then tap the tick to apply (the cross cancels).</p>
                    <div ref={editorRef} className="w-full" />
                  </div>
                ) : (
                  <div className="flex justify-center bg-base-900 p-2">
                    <canvas ref={previewRef} className="max-w-full h-auto max-h-[45vh] sm:max-h-[60vh]" aria-label={`Page ${pages.indexOf(selected) + 1} preview`} />
                  </div>
                )}
                {!selected.found && !editing && (
                  <p className="text-sm text-warn">Page edges were not found on this photo. Use Adjust corners to crop it.</p>
                )}
                <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2">
                  <button type="button" className={tool} disabled={locked} onClick={() => rotate(-1)}>Rotate left</button>
                  <button type="button" className={tool} disabled={locked} onClick={() => rotate(1)}>Rotate right</button>
                  <button type="button" className={tool} disabled={locked} onClick={() => setEditingId(selected.id)}>Adjust corners</button>
                  <button type="button" className="btn-danger !px-4 !py-2" disabled={locked} onClick={remove}>Delete page</button>
                </div>
                <div className="space-y-2">
                  <div className="font-display text-sm font-bold text-ink-100">Look</div>
                  <div className="flex flex-wrap gap-2">
                    {SCAN_FILTERS.map((f) => (
                      <button
                        key={f.id} type="button" title={f.hint} aria-pressed={selected.filter === f.id}
                        className={selected.filter === f.id ? 'btn-accent !px-4 !py-2' : tool}
                        disabled={locked} onClick={() => setFilter(f.id)}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                  {pages.length > 1 && (
                    <button type="button" className="btn-ghost !px-2 !py-2 text-xs" disabled={locked} onClick={applyFilterToAll}>
                      Use this look for all pages
                    </button>
                  )}
                </div>
              </div>

              <div className="panel p-4 space-y-2">
                <p className="text-xs text-ink-500">
                  {pages.length} page{pages.length === 1 ? '' : 's'}. Tap a page to edit it{pages.length > 1 ? '; hold and drag to reorder' : ''}.
                </p>
                <PageStrip pages={pages} selectedId={selectedId} disabled={locked} onSelect={(id) => !editing && setSelectedId(id)} onReorder={reorder} />
                {pages.length > 1 && (
                  <div className="flex gap-2">
                    <button type="button" className={tool} disabled={locked || pages[0]?.id === selected.id} onClick={() => move(-1)}>Move earlier</button>
                    <button type="button" className={tool} disabled={locked || pages[pages.length - 1]?.id === selected.id} onClick={() => move(1)}>Move later</button>
                  </div>
                )}
              </div>
            </div>

            <div className="panel p-4 space-y-4">
              <div className="font-display text-sm font-bold text-ink-100">Save or export</div>
              <label className="block text-xs text-ink-500 space-y-2">
                File name
                <input className="field-input !py-2" value={fileName} maxLength={80} onChange={(e) => setFileName(e.target.value)} />
              </label>
              <label className="block text-xs text-ink-500 space-y-2" htmlFor="scan-quality">
                Size and quality
                <Listbox id="scan-quality" className="field-input" value={prefs.quality} disabled={locked} onChange={(e) => setPref({ quality: e.target.value as ExportQuality })}>
                  {EXPORT_QUALITIES.map((q) => <option key={q.id} value={q.id}>{q.label}</option>)}
                </Listbox>
              </label>
              <label className="flex items-center gap-2 text-sm text-ink-100 min-h-11">
                <input type="checkbox" checked={prefs.ocr} disabled={locked} onChange={(e) => setPref({ ocr: e.target.checked })} />
                Make text searchable (OCR)
              </label>
              {prefs.ocr && (
                <label className="block text-xs text-ink-500 space-y-2" htmlFor="scan-language">
                  Text language
                  <Listbox id="scan-language" className="field-input" value={prefs.language} disabled={locked} onChange={(e) => setPref({ language: e.target.value as OcrLanguage })}>
                    {OCR_LANGUAGES.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
                  </Listbox>
                </label>
              )}
              <div className="grid gap-2">
                {canSave && (
                  <button type="button" className="btn-primary !px-4 !py-2 min-h-11" disabled={locked} onClick={() => void saveToHub()}>
                    Save to Documents Hub
                  </button>
                )}
                <button type="button" className={`${canSave ? 'btn-secondary' : 'btn-primary'} !px-4 !py-2 min-h-11`} disabled={locked} onClick={() => void downloadPdf()}>
                  Download PDF ({pages.length})
                </button>
                <button type="button" className={`${tool} min-h-11`} disabled={locked} onClick={() => void downloadImages()}>
                  Download {pages.length === 1 ? 'image' : 'images (ZIP)'}
                </button>
                <button type="button" className={`${tool} min-h-11`} disabled={locked} onClick={() => void shareAsLink()}>Share as a link</button>
              </div>
            </div>
          </div>
        )}

        {projectId && filed && hubFile === null && (
          <Alert tone="success">
            Saved to the Projects Documents Hub. <Link className="underline" to={`/projects/${projectId}/site-drawings`}>Open the Hub</Link>
          </Alert>
        )}
      </div>
      <LiveScanModal
        open={liveOpen} onClose={() => setLiveOpen(false)} pageCount={pages.length}
        onCapture={(shot) => { queue.current = queue.current.then(() => addFilesRef.current([shot.file], shot)).catch(() => undefined); }}
      />
      <QrReaderModal open={readerOpen} onClose={() => setReaderOpen(false)} />
      {projectId && hubFile && (
        <RegisterSiteDrawingModal
          open projectId={projectId} initialFile={hubFile} onClose={() => setHubFile(null)}
          onRegistered={() => { setSaved(true); setFiled(true); }}
        />
      )}
    </div>
  );
}
