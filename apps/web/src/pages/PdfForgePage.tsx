import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '../components/layout/PageHeader';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { SignaturePad } from '../components/pdf-forge/SignaturePad';
import { PlacementPicker, type PlacementBox } from '../components/pdf-forge/PlacementPicker';
import { usePdfPages } from '../components/pdf-forge/usePdfPages';
import { formatBytes } from '../lib/format';
import { apiErrorMessage } from '../lib/api/client';
import {
  PDF_FORGE_MAX_UPLOAD_BYTES, PDF_FORGE_MAX_UPLOAD_MB, getPdfForgeStatus, pageSpec, pagesWithout, runPdfForge, saveBlob,
  toSignaturePng, type PdfForgeOperation,
} from '../lib/api/pdf-forge.api';
import { toolKeys } from '../lib/query-keys';

// Peditor (Toolbox): open a PDF, then rotate, remove, reorder or add pages, join PDFs, sign, stamp, number,
// fill forms, shrink, crop, password-protect, compare revisions and export, all in one place. The pages are drawn
// in the browser (pdf.js); every edit runs on the M4OS server with Paperbat (MIT, github.com/TargetZero1/paperbat)
// and comes straight back, so edits chain and Undo steps back through them. Paperbat's licence notice is kept in
// THIRD-PARTY-NOTICES.md and next to the program on the server (Moe, 26 Dec 2026: "add this to toolbox in m4os
// and call it pdf editor, or something more creative").

type ToolId =
  | 'rotate' | 'delete' | 'extract' | 'reorder' | 'insert_blank' | 'insert_file' | 'merge'
  | 'sign' | 'stamp_image' | 'watermark' | 'number' | 'fill_forms'
  | 'compress' | 'crop' | 'protect' | 'sanitize'
  | 'compare' | 'preflight' | 'export';

interface ToolDef { id: ToolId; label: string; hint: string; icon: ReactNode; needsSelection?: boolean }

const I = (d: string) => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
);

const GROUPS: { title: string; tools: ToolDef[] }[] = [
  {
    title: 'Organise pages',
    tools: [
      { id: 'rotate', label: 'Rotate', hint: 'Turn pages a quarter or half turn', icon: I('M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5') },
      { id: 'delete', label: 'Delete pages', hint: 'Remove the pages you pick', icon: I('M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3'), needsSelection: true },
      { id: 'extract', label: 'Extract pages', hint: 'Save the pages you pick as a new PDF', icon: I('M8 3h8l4 4v14H8zM4 7v14h4M12 13h6M15 10l3 3-3 3'), needsSelection: true },
      { id: 'reorder', label: 'Reorder', hint: 'Move pages earlier or later', icon: I('M7 4v16M4 7l3-3 3 3M17 20V4M14 17l3 3 3-3') },
      { id: 'insert_blank', label: 'Blank page', hint: 'Add an empty page', icon: I('M6 3h9l3 3v15H6zM12 10v6M9 13h6') },
      { id: 'insert_file', label: 'Insert file', hint: 'Add a PDF, Word file or picture', icon: I('M6 3h9l3 3v15H6zM9 13l3-3 3 3M12 10v8') },
      { id: 'merge', label: 'Join PDFs', hint: 'Add other PDFs at the end', icon: I('M4 4h7v7H4zM13 13h7v7h-7zM11 7.5h3.5a2 2 0 0 1 2 2V13') },
    ],
  },
  {
    title: 'Sign and mark',
    tools: [
      { id: 'sign', label: 'Sign', hint: 'Draw or upload your signature and place it', icon: I('M3 17c3-1 4-6 6-6s1 5 3 5 3-3 4-3 2 2 5 2M3 21h18') },
      { id: 'stamp_image', label: 'Company stamp', hint: 'Place a stamp, seal or logo picture', icon: I('M9 3h6v5l3 3H6l3-3zM5 14h14v3H5zM4 21h16') },
      { id: 'watermark', label: 'Status watermark', hint: 'APPROVED, FOR INFORMATION, SUPERSEDED…', icon: I('M4 20L20 4M7 4h13v13') },
      { id: 'number', label: 'Numbers & references', hint: 'Page numbers, reference prefix, header, footer', icon: I('M4 6h3v12M4 18h6M14 6h5l-5 6h3a3 3 0 1 1-3 3') },
      { id: 'fill_forms', label: 'Fill form', hint: 'Type into the PDF\u2019s own form fields', icon: I('M5 4h14v16H5zM8 8h8M8 12h8M8 16h5') },
    ],
  },
  {
    title: 'Shrink and secure',
    tools: [
      { id: 'compress', label: 'Compress', hint: 'Make the file smaller to email', icon: I('M8 4l4 4 4-4M8 20l4-4 4 4M4 12h16') },
      { id: 'crop', label: 'Crop margins', hint: 'Trim the page edges', icon: I('M6 2v16h16M2 6h16v16') },
      { id: 'protect', label: 'Password', hint: 'Save a password-protected copy', icon: I('M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4') },
      { id: 'sanitize', label: 'Remove hidden data', hint: 'Strip author, software and other hidden details', icon: I('M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4') },
    ],
  },
  {
    title: 'Check and export',
    tools: [
      { id: 'compare', label: 'Compare revisions', hint: 'See what changed between two PDFs', icon: I('M4 4h7v16H4zM13 4h7v16h-7zM7 9h1M16 9h1M7 13h1M16 15h1') },
      { id: 'preflight', label: 'Print check', hint: 'Score fonts, pictures and settings before printing', icon: I('M7 8V3h10v5M5 8h14v8h-3M8 14h8v7H8zM17 11h.01') },
      { id: 'export', label: 'Export', hint: 'Word, Markdown, web page or pictures', icon: I('M12 3v12M8 11l4 4 4-4M4 17v4h16v-4') },
    ],
  },
];
const TOOLS = new Map(GROUPS.flatMap((g) => g.tools).map((t) => [t.id, t]));

const WATERMARKS = ['APPROVED FOR CONSTRUCTION', 'FOR INFORMATION ONLY', 'NOT FOR CONSTRUCTION', 'PRELIMINARY', 'SUPERSEDED', 'CONFIDENTIAL'];

interface Doc { blob: Blob; name: string }
type Stage = { kind: 'idle' } | { kind: 'uploading'; fraction: number } | { kind: 'working' };
type Insight =
  | { kind: 'preflight'; result: { score?: number; issues?: string[]; page_count?: number; file_size_bytes?: number } }
  | { kind: 'compare'; result: { diff_pixel_percent?: number; added_lines?: string[]; removed_lines?: string[]; page_number?: number }; diffUrl: string | null };

const asFile = (doc: Doc) => (doc.blob instanceof File && doc.blob.name === doc.name ? doc.blob : new File([doc.blob], doc.name, { type: 'application/pdf' }));
const stemOf = (name: string) => name.replace(/\.[^.]+$/, '') || 'document';

export default function PdfForgePage() {
  const status = useQuery({ queryKey: toolKeys.pdfStatus(), queryFn: getPdfForgeStatus, staleTime: 10 * 60_000 });
  const [doc, setDoc] = useState<Doc | null>(null);
  const [history, setHistory] = useState<Doc[]>([]);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [tool, setTool] = useState<ToolId | null>(null);
  const [stage, setStage] = useState<Stage>({ kind: 'idle' });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [insight, setInsight] = useState<Insight | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const pages = usePdfPages(doc?.blob ?? null);
  const pageCount = pages.status === 'ready' ? pages.pageCount : 0;
  const busy = stage.kind !== 'idle';
  const panel = useRef<HTMLDivElement>(null);
  const unavailable = status.data?.available === false;

  useEffect(() => { if (tool) panel.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }); }, [tool]);

  const sortedSelection = useMemo(() => [...selected].sort((a, b) => a - b), [selected]);

  function open(files: FileList | File[] | null) {
    const file = files?.[0];
    if (!file) return;
    setError(''); setNotice(''); setInsight(null);
    if (!/\.pdf$/i.test(file.name)) { setError('Open a PDF file. To start from photos, use Make a PDF from photos.'); return; }
    if (file.size > PDF_FORGE_MAX_UPLOAD_BYTES) { setError(`${file.name} is ${formatBytes(file.size)}, over the ${PDF_FORGE_MAX_UPLOAD_MB} MB limit for Peditor.`); return; }
    setDoc({ blob: file, name: file.name });
    setHistory([]); setSelected(new Set()); setTool(null);
  }

  function close() {
    setDoc(null); setHistory([]); setSelected(new Set()); setTool(null); setError(''); setNotice(''); setInsight(null);
  }

  async function call(op: PdfForgeOperation, options: Record<string, unknown>, files: File[]) {
    setError(''); setNotice('');
    try {
      return await runPdfForge(op, options, files, (kind, fraction) => setStage(kind === 'uploading' ? { kind, fraction: fraction ?? 0 } : { kind }));
    } catch (err) {
      setError(err instanceof Error ? err.message : apiErrorMessage(err));
      return null;
    } finally {
      setStage({ kind: 'idle' });
    }
  }

  /** Runs an edit and makes its result the working copy (Undo goes back). */
  async function edit(op: PdfForgeOperation, options: Record<string, unknown>, extras: File[], done: string) {
    if (!doc) return;
    const res = await call(op, options, [asFile(doc), ...extras]);
    if (res?.kind !== 'file') return;
    setHistory((h) => [...h.slice(-19), doc]);
    setDoc({ blob: res.blob, name: doc.name });
    setSelected(new Set());
    setTool(null);
    setNotice(done);
  }

  /** Runs a tool whose result is a separate download (an extract, a Word file, a protected copy). */
  async function exportFile(op: PdfForgeOperation, options: Record<string, unknown>, extras: File[] = []) {
    if (!doc) return;
    const res = await call(op, options, [asFile(doc), ...extras]);
    if (res?.kind !== 'file') return;
    const name = op === 'keep_pages' ? `${stemOf(doc.name)}-pages.pdf` : op === 'protect' ? `${stemOf(doc.name)}-protected.pdf` : res.filename;
    saveBlob(res.blob, name);
    setNotice(`Saved ${name} · ${formatBytes(res.blob.size)}`);
  }

  function undo() {
    const prev = history[history.length - 1];
    if (!prev) return;
    setHistory((h) => h.slice(0, -1));
    setDoc(prev);
    setSelected(new Set());
    setNotice('Went back one step.');
  }

  async function fromPhotos(files: FileList | null) {
    const list = files ? [...files] : [];
    if (list.length === 0) return;
    setError(''); setNotice('');
    const res = await call('from_images', {}, list);
    if (res?.kind !== 'file') return;
    const name = `${stemOf(list[0].name)}.pdf`;
    setDoc({ blob: res.blob, name }); setHistory([]); setSelected(new Set()); setTool(null);
    setNotice(`Made a ${list.length}-page PDF from your photos.`);
  }

  function toggle(page: number) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(page)) next.delete(page); else next.add(page);
      return next;
    });
  }

  function download() {
    if (!doc) return;
    const name = history.length > 0 ? `${stemOf(doc.name)}-edited.pdf` : doc.name;
    saveBlob(doc.blob, name);
  }

  const toolDef = tool ? TOOLS.get(tool) : null;

  return (
    <div className="flex flex-col">
      <PageHeader
        eyebrow="Toolbox"
        title="Peditor"
        subtitle="Edit, sign, stamp, number, shrink, protect and compare PDFs: shop drawings, submittals, letters and forms."
        actions={doc ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={undo} disabled={busy || history.length === 0} className="min-h-11">Undo</Button>
            <Button onClick={download} disabled={busy} className="min-h-11">Download PDF</Button>
          </div>
        ) : undefined}
      />
      <div className="p-4 sm:p-6 flex flex-col items-center">
        <div className="w-full max-w-5xl flex flex-col gap-4">
          {status.isError && <Alert tone="danger" title="Peditor could not be reached">{apiErrorMessage(status.error)}</Alert>}
          {unavailable && <Alert tone="warning" title="Peditor is not installed yet">It is being set up on the server. Please try again after the next update.</Alert>}
          {error && <Alert tone="danger" title="Not done" onDismiss={() => setError('')}>{error}</Alert>}
          {notice && !error && <Alert tone="success" onDismiss={() => setNotice('')}>{notice}</Alert>}
          {busy && (
            <div className="panel p-4 flex items-center gap-4 text-sm text-ink-300" role="status">
              <svg aria-hidden="true" className="w-4 h-4 animate-spin text-blueprint" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2.5" opacity="0.25" /><path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" /></svg>
              {stage.kind === 'uploading' ? `Uploading ${Math.round(stage.fraction * 100)}%` : 'Working on your PDF…'}
            </div>
          )}

          {!doc ? (
            <div className="panel p-4 sm:p-6 flex flex-col gap-4">
              <label
                className={`flex flex-col items-center gap-2 text-center rounded-card border-2 border-dashed px-4 py-12 cursor-pointer transition-colors bg-base-900 ${dragOver ? 'border-blueprint' : 'border-base-600 hover:border-blueprint'} ${unavailable || busy ? 'pointer-events-none opacity-60' : ''}`}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => { e.preventDefault(); setDragOver(false); open(e.dataTransfer.files); }}
              >
                <input type="file" accept="application/pdf,.pdf" className="sr-only" disabled={unavailable || busy} onChange={(e) => { open(e.target.files); e.target.value = ''; }} data-testid="open-pdf" />
                <svg aria-hidden="true" viewBox="0 0 24 24" className="w-10 h-10 text-blueprint" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M7 3h8l4 4v14H7z" /><path d="M15 3v4h4" /><path d="M4 14l3-3 2 2-3 3H4zM9.5 10.5l1.5-1.5 2 2-1.5 1.5" />
                </svg>
                <span className="text-base font-semibold text-ink-100">Drop a PDF here or tap to open one</span>
                <span className="text-sm text-ink-500">Shop drawings, submittals, letters, forms. Up to {PDF_FORGE_MAX_UPLOAD_MB} MB.</span>
              </label>
              <label className={`self-center inline-flex items-center gap-2 text-sm font-semibold text-blueprint hover:underline cursor-pointer min-h-11 ${unavailable || busy ? 'pointer-events-none opacity-60' : ''}`}>
                <input type="file" multiple accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={unavailable || busy} onChange={(e) => { void fromPhotos(e.target.files); e.target.value = ''; }} data-testid="from-photos" />
                <svg aria-hidden="true" viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="1.7"><rect x="3" y="6" width="18" height="14" rx="2" /><circle cx="12" cy="13" r="3.5" /><path d="M8 6l1.5-2h5L16 6" /></svg>
                Make a PDF from photos
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-2">
                {GROUPS.map((g) => (
                  <div key={g.title} className="rounded-lg bg-base-900 border border-base-700 p-4">
                    <div className="text-sm font-semibold text-ink-100">{g.title}</div>
                    <div className="text-xs text-ink-500 mt-2">{g.tools.map((t) => t.label).join(' · ')}</div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <>
              <div className="panel p-4 sm:p-4 flex flex-wrap sm:flex-nowrap items-center gap-4">
                <div className="w-11 h-11 shrink-0 rounded-lg bg-signal/10 border border-signal/30 flex items-center justify-center text-xs font-bold text-signal">PDF</div>
                <div className="min-w-0 flex-1">
                  <div className="text-base font-semibold text-ink-100 truncate" dir="auto">{doc.name}</div>
                  <div className="text-sm text-ink-500">
                    {pageCount ? `${pageCount} page${pageCount === 1 ? '' : 's'} · ` : ''}{formatBytes(doc.blob.size)}
                    {history.length > 0 && ` · ${history.length} edit${history.length === 1 ? '' : 's'}, not saved until you download`}
                  </div>
                </div>
                <RemoveFile busy={busy} edits={history.length} onRemove={close} />
              </div>

              {pages.status === 'locked' && <UnlockPanel busy={busy} onUnlock={(password) => void edit('unlock', { password }, [], 'Password removed. You can edit this PDF now.')} />}
              {pages.status === 'error' && <Alert tone="warning" title="The pages could not be shown">The tools still work on this file. If it is damaged, try Compress, which rebuilds it.</Alert>}

              {pages.status !== 'locked' && (
                <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
                  <section className="panel p-4 sm:p-4 flex flex-col gap-4 min-w-0" aria-label="Pages">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-sm text-ink-300">
                        {selected.size ? `${selected.size} page${selected.size === 1 ? '' : 's'} picked` : 'Tap pages to pick them'}
                      </div>
                      <div className="flex gap-2">
                        <button type="button" className="text-sm font-semibold text-blueprint hover:underline min-h-10 px-2" onClick={() => setSelected(new Set(Array.from({ length: pageCount }, (_, k) => k + 1)))} disabled={!pageCount}>All</button>
                        <button type="button" className="text-sm font-semibold text-blueprint hover:underline min-h-10 px-2 disabled:opacity-40" onClick={() => setSelected(new Set())} disabled={!selected.size}>None</button>
                      </div>
                    </div>
                    {pages.status === 'loading' && <p className="text-sm text-ink-500">Reading the pages…</p>}
                    {pages.status === 'ready' && (
                      <ul className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2 sm:gap-4">
                        {pages.pages.map((p, i) => {
                          const n = i + 1;
                          const on = selected.has(n);
                          return (
                            <li key={n}>
                              <button
                                type="button"
                                onClick={() => toggle(n)}
                                aria-pressed={on}
                                aria-label={`Page ${n}`}
                                className={`group relative w-full rounded-lg border-2 bg-white overflow-hidden transition-all ${on ? 'border-blueprint ring-2 ring-blueprint/40' : 'border-base-600 hover:border-blueprint/60'}`}
                                style={{ aspectRatio: String(p.aspect) }}
                              >
                                {p.thumb ? <img src={p.thumb} alt="" className="absolute inset-0 w-full h-full object-contain" /> : <span className="absolute inset-0 animate-pulse bg-[#eef1f5]" />}
                                <span className={`absolute left-1 bottom-1 min-w-6 h-6 px-2 rounded-md text-xs font-bold tabular-nums flex items-center justify-center ${on ? 'bg-blueprint text-base-950' : 'bg-base-950/80 text-ink-100'}`}>{n}</span>
                                {on && <span className="absolute right-1 top-1 w-6 h-6 rounded-full bg-blueprint text-base-950 flex items-center justify-center text-sm font-bold" aria-hidden="true">✓</span>}
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </section>

                  <aside className="flex flex-col gap-4 min-w-0">
                    {toolDef ? (
                      <div ref={panel} className="panel p-4 flex flex-col gap-4 scroll-mt-20">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-eyebrow font-semibold uppercase tracking-[0.12em] text-ink-500">Tool</div>
                            <h2 className="text-lg font-bold text-ink-100">{toolDef.label}</h2>
                            <p className="text-sm text-ink-500">{toolDef.hint}</p>
                          </div>
                          <Button variant="ghost" onClick={() => { setTool(null); setInsight(null); }} disabled={busy} className="min-h-10">Back</Button>
                        </div>
                        <ToolPanel
                          tool={toolDef.id}
                          doc={doc}
                          pageCount={pageCount}
                          selection={sortedSelection}
                          busy={busy}
                          insight={insight}
                          edit={edit}
                          exportFile={exportFile}
                          check={async (op, options, extras) => {
                            setInsight(null);
                            const res = await call(op, options, [asFile(doc), ...extras]);
                            if (res?.kind !== 'json') return null;
                            return res.data;
                          }}
                          setInsight={setInsight}
                        />
                      </div>
                    ) : (
                      GROUPS.map((g) => (
                        <div key={g.title} className="panel p-4 sm:p-4">
                          <div className="text-eyebrow font-semibold uppercase tracking-[0.12em] text-ink-500 mb-2">{g.title}</div>
                          <div className="grid grid-cols-2 gap-2">
                            {g.tools.map((t) => (
                              <button
                                key={t.id}
                                type="button"
                                onClick={() => { setTool(t.id); setInsight(null); setNotice(''); }}
                                disabled={busy || unavailable}
                                className="flex items-center gap-2 text-left min-h-12 px-4 py-2 rounded-lg border border-base-600 bg-base-900 text-sm font-semibold text-ink-200 hover:border-blueprint hover:text-ink-100 disabled:opacity-50"
                                title={t.hint}
                              >
                                <span className="text-blueprint shrink-0">{t.icon}</span>
                                <span className="min-w-0">{t.label}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      ))
                    )}
                  </aside>
                </div>
              )}
            </>
          )}
          <p className="text-xs text-ink-500 text-center">Your files are deleted from the server as soon as each step is done. The working copy stays in this browser tab until you download it or remove it.</p>
        </div>
      </div>
    </div>
  );
}

function TrashIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
    </svg>
  );
}

/** Takes the open PDF off the page. With edits not yet downloaded, it asks once first, since they would be lost. */
function RemoveFile({ busy, edits, onRemove }: { busy: boolean; edits: number; onRemove: () => void }) {
  const [asking, setAsking] = useState(false);
  if (asking) {
    return (
      <div className="w-full sm:w-auto flex items-center justify-between sm:flex-col sm:items-end gap-2 shrink-0">
        <span className="text-xs text-ink-300 text-right">Your {edits} edit{edits === 1 ? '' : 's'} will be lost.</span>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={() => setAsking(false)} className="min-h-10">Keep</Button>
          <Button variant="danger" onClick={onRemove} className="min-h-10">Remove</Button>
        </div>
      </div>
    );
  }
  return (
    <Button variant="ghost" disabled={busy} onClick={() => (edits > 0 ? setAsking(true) : onRemove())} className="shrink-0 min-h-11 gap-2" aria-label="Remove file">
      <TrashIcon />
      <span className="hidden sm:inline">Remove file</span>
    </Button>
  );
}

function UnlockPanel({ busy, onUnlock }: { busy: boolean; onUnlock: (password: string) => void }) {
  const [password, setPassword] = useState('');
  return (
    <form className="panel p-4 flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (password) onUnlock(password); }}>
      <div className="text-base font-semibold text-ink-100">This PDF is password-protected</div>
      <p className="text-sm text-ink-500">Type its password to remove the protection and edit it. The password is used once and not kept.</p>
      <input type="password" className="field-input min-h-11" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" aria-label="PDF password" />
      <Button type="submit" loading={busy} disabled={!password} className="self-start min-h-11">Remove password</Button>
    </form>
  );
}

// ---- one tool's settings ----------------------------------------------------------------------------------------

interface PanelProps {
  tool: ToolId;
  doc: Doc;
  pageCount: number;
  selection: number[];
  busy: boolean;
  insight: Insight | null;
  edit: (op: PdfForgeOperation, options: Record<string, unknown>, extras: File[], done: string) => Promise<void>;
  exportFile: (op: PdfForgeOperation, options: Record<string, unknown>, extras?: File[]) => Promise<void>;
  check: (op: PdfForgeOperation, options: Record<string, unknown>, extras: File[]) => Promise<{ result: unknown; diffPng?: string | null } | null>;
  setInsight: (i: Insight | null) => void;
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on}
      className={`min-h-10 px-4 rounded-lg border text-sm font-semibold transition-colors ${on ? 'border-blueprint bg-blueprint/15 text-ink-100' : 'border-base-600 bg-base-900 text-ink-300 hover:border-blueprint hover:text-ink-100'}`}>
      {children}
    </button>
  );
}

function Scope({ selection }: { selection: number[] }) {
  return <p className="text-sm text-ink-500">{selection.length ? `Pages ${pageSpec(selection).replace(/,/g, ', ')}` : 'Every page (tap pages first to choose some)'}</p>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="flex flex-col gap-2 text-sm text-ink-300"><span className="font-semibold">{label}</span>{children}</label>;
}

function FilePick({ label, accept, multiple, files, onFiles }: { label: string; accept: string; multiple?: boolean; files: File[]; onFiles: (f: File[]) => void }) {
  return (
    <div className="flex flex-col gap-2">
      <label className="inline-flex items-center justify-center gap-2 min-h-11 px-4 rounded-lg border border-dashed border-base-600 bg-base-900 text-sm font-semibold text-ink-200 hover:border-blueprint cursor-pointer">
        <input type="file" accept={accept} multiple={multiple} className="sr-only" onChange={(e) => { onFiles(e.target.files ? [...e.target.files] : []); e.target.value = ''; }} />
        {label}
      </label>
      {files.length > 0 && (
        <ul className="text-sm text-ink-300 flex flex-col gap-2">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate" dir="auto">{f.name} · {formatBytes(f.size)}</span>
              <button type="button" onClick={() => onFiles(files.filter((_, k) => k !== i))} aria-label={`Remove ${f.name}`}
                className="shrink-0 w-10 h-10 rounded-lg flex items-center justify-center text-ink-500 hover:text-danger hover:bg-danger/10">
                <TrashIcon />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Position({ pageCount, selection, value, onChange }: { pageCount: number; selection: number[]; value: number; onChange: (n: number) => void }) {
  useEffect(() => { if (selection.length) onChange(selection[selection.length - 1]); }, [selection, onChange]);
  return (
    <Field label="Where">
      <select className="field-input min-h-11" value={value} onChange={(e) => onChange(Number(e.target.value))}>
        <option value={0}>At the start</option>
        {Array.from({ length: Math.max(0, pageCount - 1) }, (_, k) => k + 1).map((n) => <option key={n} value={n}>After page {n}</option>)}
        {pageCount > 0 && <option value={pageCount}>At the end</option>}
      </select>
    </Field>
  );
}

function ToolPanel(p: PanelProps) {
  switch (p.tool) {
    case 'rotate': return <RotatePanel {...p} />;
    case 'delete': return <DeletePanel {...p} />;
    case 'extract': return <ExtractPanel {...p} />;
    case 'reorder': return <ReorderPanel {...p} />;
    case 'insert_blank': return <InsertBlankPanel {...p} />;
    case 'insert_file': return <InsertFilePanel {...p} />;
    case 'merge': return <MergePanel {...p} />;
    case 'sign': return <StampPanel {...p} mode="sign" />;
    case 'stamp_image': return <StampPanel {...p} mode="stamp" />;
    case 'watermark': return <WatermarkPanel {...p} />;
    case 'number': return <NumberPanel {...p} />;
    case 'fill_forms': return <FormsPanel {...p} />;
    case 'compress': return <CompressPanel {...p} />;
    case 'crop': return <CropPanel {...p} />;
    case 'protect': return <ProtectPanel {...p} />;
    case 'sanitize': return <SanitizePanel {...p} />;
    case 'compare': return <ComparePanel {...p} />;
    case 'preflight': return <PreflightPanel {...p} />;
    case 'export': return <ExportPanel {...p} />;
  }
}

function Apply({ busy, disabled, onClick, children }: { busy: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <div className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] md:bottom-0 -mx-4 px-4 py-4 bg-base-800/95 backdrop-blur border-t border-base-600/60">
      <Button onClick={onClick} loading={busy} disabled={disabled} className="w-full justify-center min-h-11">{children}</Button>
    </div>
  );
}

function RotatePanel({ selection, busy, edit }: PanelProps) {
  const [degrees, setDegrees] = useState(90);
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Chip on={degrees === 90} onClick={() => setDegrees(90)}>Turn right</Chip>
        <Chip on={degrees === 180} onClick={() => setDegrees(180)}>Upside down</Chip>
        <Chip on={degrees === 270} onClick={() => setDegrees(270)}>Turn left</Chip>
      </div>
      <Scope selection={selection} />
      <Apply busy={busy} onClick={() => void edit('rotate', { degrees, ...(selection.length ? { pages: pageSpec(selection) } : {}) }, [], 'Pages rotated.')}>Rotate</Apply>
    </>
  );
}

function DeletePanel({ selection, pageCount, busy, edit }: PanelProps) {
  const all = selection.length >= pageCount;
  return (
    <>
      <Scope selection={selection} />
      {!selection.length && <p className="text-sm text-ink-300">Tap the pages to delete first.</p>}
      {all && selection.length > 0 && <p className="text-sm text-danger">A PDF needs at least one page. Leave one page unpicked.</p>}
      <Apply busy={busy} disabled={!selection.length || all}
        onClick={() => void edit('keep_pages', { pages: pageSpec(pagesWithout(pageCount, new Set(selection))) }, [], `${selection.length} page${selection.length === 1 ? '' : 's'} deleted.`)}>
        {selection.length ? `Delete ${selection.length} page${selection.length === 1 ? '' : 's'}` : 'Pick pages to delete'}
      </Apply>
    </>
  );
}

function ExtractPanel({ selection, busy, exportFile }: PanelProps) {
  return (
    <>
      <Scope selection={selection} />
      <p className="text-sm text-ink-500">Saves the picked pages as a new PDF. This PDF stays as it is.</p>
      <Apply busy={busy} disabled={!selection.length} onClick={() => void exportFile('keep_pages', { pages: pageSpec(selection) })}>
        {selection.length ? `Save ${selection.length} page${selection.length === 1 ? '' : 's'} as a new PDF` : 'Pick pages to extract'}
      </Apply>
    </>
  );
}

function ReorderPanel({ pageCount, busy, edit }: PanelProps) {
  const [order, setOrder] = useState<number[]>(() => Array.from({ length: pageCount }, (_, k) => k + 1));
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => { setOrder(Array.from({ length: pageCount }, (_, k) => k + 1)); setAt(null); }, [pageCount]);
  const move = (to: number) => {
    if (at === null) return;
    const next = [...order];
    const [item] = next.splice(at, 1);
    const pos = Math.max(0, Math.min(next.length, to));
    next.splice(pos, 0, item);
    setOrder(next);
    setAt(pos);
  };
  const changed = order.some((n, i) => n !== i + 1);
  return (
    <>
      <p className="text-sm text-ink-500">Tap a page number, then move it.</p>
      <div className="flex flex-wrap gap-2" role="listbox" aria-label="Page order">
        {order.map((n, i) => (
          <button key={n} type="button" role="option" aria-selected={at === i} onClick={() => setAt(i)}
            className={`min-w-10 min-h-10 px-2 rounded-md border text-sm font-bold tabular-nums ${at === i ? 'border-blueprint bg-blueprint text-base-950' : n !== i + 1 ? 'border-blueprint/60 text-ink-100 bg-base-900' : 'border-base-600 text-ink-300 bg-base-900'}`}>
            {n}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" disabled={at === null || at === 0} onClick={() => move(0)} className="justify-center min-h-11">To the start</Button>
        <Button variant="secondary" disabled={at === null || at === order.length - 1} onClick={() => move(order.length)} className="justify-center min-h-11">To the end</Button>
        <Button variant="secondary" disabled={at === null || at === 0} onClick={() => move((at ?? 0) - 1)} className="justify-center min-h-11">Earlier</Button>
        <Button variant="secondary" disabled={at === null || at === order.length - 1} onClick={() => move((at ?? 0) + 1)} className="justify-center min-h-11">Later</Button>
      </div>
      <Apply busy={busy} disabled={!changed} onClick={() => void edit('keep_pages', { pages: pageSpec(order) }, [], 'Pages reordered.')}>Save the new order</Apply>
    </>
  );
}

function InsertBlankPanel({ pageCount, selection, busy, edit }: PanelProps) {
  const [after, setAfter] = useState(pageCount);
  return (
    <>
      <Position pageCount={pageCount} selection={selection} value={after} onChange={setAfter} />
      <Apply busy={busy} onClick={() => void edit('insert_blank', { after }, [], 'Blank page added.')}>Add a blank page</Apply>
    </>
  );
}

function InsertFilePanel({ pageCount, selection, busy, edit }: PanelProps) {
  const [after, setAfter] = useState(pageCount);
  const [files, setFiles] = useState<File[]>([]);
  return (
    <>
      <FilePick label="Choose a PDF, Word file or picture" accept=".pdf,.docx,image/png,image/jpeg,image/webp" files={files} onFiles={(f) => setFiles(f.slice(0, 1))} />
      <Position pageCount={pageCount} selection={selection} value={after} onChange={setAfter} />
      <Apply busy={busy} disabled={!files.length} onClick={() => void edit('insert_file', { after }, files, `${files[0]?.name ?? 'File'} inserted.`)}>Insert</Apply>
    </>
  );
}

function MergePanel({ busy, edit }: PanelProps) {
  const [files, setFiles] = useState<File[]>([]);
  return (
    <>
      <FilePick label="Choose PDFs to add at the end" accept="application/pdf,.pdf" multiple files={files} onFiles={setFiles} />
      <Apply busy={busy} disabled={!files.length} onClick={() => void edit('merge', {}, files, `${files.length} PDF${files.length === 1 ? '' : 's'} joined at the end.`)}>
        {files.length ? `Join ${files.length} PDF${files.length === 1 ? '' : 's'}` : 'Choose PDFs first'}
      </Apply>
    </>
  );
}

function StampPanel({ doc, pageCount, selection, busy, edit, mode }: PanelProps & { mode: 'sign' | 'stamp' }) {
  const [source, setSource] = useState<'draw' | 'upload'>(mode === 'sign' ? 'draw' : 'upload');
  const [png, setPng] = useState<Blob | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [aspect, setAspect] = useState(3);
  const [clearPaper, setClearPaper] = useState(mode === 'sign');
  const [raw, setRaw] = useState<File | null>(null);
  const [box, setBox] = useState<PlacementBox | null>(null);
  const [everyPicked, setEveryPicked] = useState(false);
  const page = Math.min(Math.max(selection[0] ?? 1, 1), Math.max(pageCount, 1));

  useEffect(() => {
    if (!png) { setImageUrl(null); return; }
    const url = URL.createObjectURL(png);
    setImageUrl(url);
    const img = new Image();
    img.onload = () => setAspect(img.naturalWidth / Math.max(1, img.naturalHeight));
    img.src = url;
    return () => URL.revokeObjectURL(url);
  }, [png]);

  useEffect(() => {
    if (!raw) return;
    let cancelled = false;
    toSignaturePng(raw, clearPaper).then((b) => { if (!cancelled) setPng(b); }).catch(() => { if (!cancelled) setPng(null); });
    return () => { cancelled = true; };
  }, [raw, clearPaper]);

  function apply() {
    if (!png || !box) return;
    const file = new File([png], mode === 'sign' ? 'signature.png' : 'stamp.png', { type: 'image/png' });
    if (mode === 'sign') {
      const pages = everyPicked && selection.length > 1 ? { pages: pageSpec(selection) } : {};
      void edit('sign', { page, ...box, ...pages }, [file], 'Signature added.');
    } else {
      void edit('insert_image', { page, ...box }, [file], 'Stamp added.');
    }
  }

  return (
    <>
      {mode === 'sign' && (
        <div className="flex gap-2">
          <Chip on={source === 'draw'} onClick={() => { setSource('draw'); setPng(null); setRaw(null); }}>Draw</Chip>
          <Chip on={source === 'upload'} onClick={() => { setSource('upload'); setPng(null); }}>Upload a photo</Chip>
        </div>
      )}
      {source === 'draw' ? (
        <SignaturePad onChange={setPng} />
      ) : (
        <>
          <FilePick label={mode === 'sign' ? 'Choose a photo of your signature' : 'Choose the stamp or logo picture'} accept="image/png,image/jpeg,image/webp" files={raw ? [raw] : []} onFiles={(f) => setRaw(f[0] ?? null)} />
          <label className="flex items-center gap-2 text-sm text-ink-300 min-h-10">
            <input type="checkbox" checked={clearPaper} onChange={(e) => setClearPaper(e.target.checked)} />
            Remove the white paper around it
          </label>
        </>
      )}
      <div className="text-sm font-semibold text-ink-300">Page {page}{selection.length ? '' : ' (tap a page on the left to choose another)'}</div>
      <PlacementPicker file={doc.blob} pageNumber={page} imageUrl={imageUrl} imageAspect={aspect} value={box} onChange={(b) => setBox(b)} />
      {mode === 'sign' && selection.length > 1 && (
        <label className="flex items-center gap-2 text-sm text-ink-300 min-h-10">
          <input type="checkbox" checked={everyPicked} onChange={(e) => setEveryPicked(e.target.checked)} />
          Same place on all {selection.length} picked pages
        </label>
      )}
      <Apply busy={busy} disabled={!png || !box} onClick={apply}>{mode === 'sign' ? 'Sign' : 'Place stamp'}</Apply>
    </>
  );
}

function WatermarkPanel({ busy, edit }: PanelProps) {
  const [text, setText] = useState(WATERMARKS[0]);
  const [opacity, setOpacity] = useState(0.22);
  const [size, setSize] = useState(54);
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {WATERMARKS.map((w) => <Chip key={w} on={text === w} onClick={() => setText(w)}>{w}</Chip>)}
      </div>
      <Field label="Or type your own">
        <input className="field-input min-h-11" value={text} maxLength={60} onChange={(e) => setText(e.target.value.replace(/[\r\n]/g, ' '))} />
      </Field>
      <Field label={`Strength ${Math.round(opacity * 100)}%`}>
        <input type="range" min={0.08} max={0.8} step={0.02} value={opacity} onChange={(e) => setOpacity(Number(e.target.value))} className="accent-[rgb(var(--rc-blueprint))]" />
      </Field>
      <Field label={`Text size ${size}`}>
        <input type="range" min={20} max={120} step={2} value={size} onChange={(e) => setSize(Number(e.target.value))} className="accent-[rgb(var(--rc-blueprint))]" />
      </Field>
      <p className="text-sm text-ink-500">Goes across the middle of every page.</p>
      <Apply busy={busy} disabled={!text.trim()} onClick={() => void edit('watermark', { text: text.trim(), opacity, size }, [], `Watermark ${text.trim()} added.`)}>Add watermark</Apply>
    </>
  );
}

function NumberPanel({ busy, edit }: PanelProps) {
  const [pageNumbers, setPageNumbers] = useState(true);
  const [prefix, setPrefix] = useState('');
  const [start, setStart] = useState(1);
  const [header, setHeader] = useState('');
  const [footer, setFooter] = useState('');
  const any = pageNumbers || prefix.trim() || header.trim() || footer.trim();
  return (
    <>
      <label className="flex items-center gap-2 text-sm text-ink-300 min-h-10">
        <input type="checkbox" checked={pageNumbers} onChange={(e) => setPageNumbers(e.target.checked)} />
        Page numbers (Page 1 of 12)
      </label>
      <Field label="Reference prefix, numbered page by page">
        <input className="field-input min-h-11" placeholder="e.g. YBV-SD-" value={prefix} maxLength={30} onChange={(e) => setPrefix(e.target.value)} />
      </Field>
      <Field label="First number">
        <input type="number" className="field-input min-h-11" min={0} value={start} onChange={(e) => setStart(Math.max(0, Math.floor(Number(e.target.value) || 0)))} />
      </Field>
      <Field label="Header text">
        <input className="field-input min-h-11" placeholder="e.g. Project name · Submittal" value={header} maxLength={120} onChange={(e) => setHeader(e.target.value)} />
      </Field>
      <Field label="Footer text">
        <input className="field-input min-h-11" placeholder="e.g. M4 Contracting" value={footer} maxLength={120} onChange={(e) => setFooter(e.target.value)} />
      </Field>
      <Apply busy={busy} disabled={!any} onClick={() => void edit('number', {
        pageNumbers, start, ...(prefix.trim() && { prefix: prefix.trim() }), ...(header.trim() && { header: header.trim() }), ...(footer.trim() && { footer: footer.trim() }),
      }, [], 'Numbers and text added to every page.')}>Add to every page</Apply>
    </>
  );
}

interface FormField { name: string; field_type?: string; value?: string; read_only?: boolean }

function FormsPanel({ busy, edit, check }: PanelProps) {
  const [fields, setFields] = useState<FormField[] | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  useEffect(() => {
    let cancelled = false;
    void check('forms', {}, []).then((res) => {
      if (cancelled || !res) return;
      const list = Array.isArray(res.result) ? (res.result as FormField[]).filter((f) => f && typeof f.name === 'string') : [];
      setFields(list);
      setValues(Object.fromEntries(list.map((f) => [f.name, f.value ?? ''])));
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read the fields once when the tool opens
  }, []);
  if (fields === null) return <p className="text-sm text-ink-500">{busy ? 'Reading the form…' : 'The form could not be read.'}</p>;
  if (fields.length === 0) return <p className="text-sm text-ink-300">This PDF has no form fields to fill. Use Sign or Numbers & references to add text instead.</p>;
  const changed = Object.fromEntries(fields.filter((f) => !f.read_only && (values[f.name] ?? '') !== (f.value ?? '')).map((f) => [f.name, values[f.name] ?? '']));
  return (
    <>
      <div className="flex flex-col gap-4 max-h-[50vh] overflow-y-auto pr-2">
        {fields.map((f) => (
          <Field key={f.name} label={f.name}>
            <input className="field-input min-h-11" value={values[f.name] ?? ''} disabled={f.read_only} onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))} dir="auto" />
          </Field>
        ))}
      </div>
      <Apply busy={busy} disabled={!Object.keys(changed).length} onClick={() => void edit('fill_forms', { fields: changed }, [], 'Form filled.')}>Fill the form</Apply>
    </>
  );
}

function CompressPanel({ doc, busy, edit }: PanelProps) {
  const [preset, setPreset] = useState<'light' | 'balanced' | 'extreme'>('balanced');
  const before = doc.blob.size;
  return (
    <>
      <div className="flex flex-col gap-2">
        <Chip on={preset === 'light'} onClick={() => setPreset('light')}>Light · best quality</Chip>
        <Chip on={preset === 'balanced'} onClick={() => setPreset('balanced')}>Balanced · good for email</Chip>
        <Chip on={preset === 'extreme'} onClick={() => setPreset('extreme')}>Strong · smallest file</Chip>
      </div>
      <p className="text-sm text-ink-500">Now {formatBytes(before)}. Pictures and scans shrink the most; line drawings are already small.</p>
      <Apply busy={busy} onClick={() => void edit('compress', { preset }, [], 'Compressed. The new size shows at the top.')}>Compress</Apply>
    </>
  );
}

function CropPanel({ selection, busy, edit }: PanelProps) {
  const [m, setM] = useState({ top: 0.05, bottom: 0.05, left: 0.05, right: 0.05 });
  return (
    <>
      {(['top', 'bottom', 'left', 'right'] as const).map((side) => (
        <Field key={side} label={`${side[0].toUpperCase()}${side.slice(1)} ${Math.round(m[side] * 100)}%`}>
          <input type="range" min={0} max={0.4} step={0.01} value={m[side]} onChange={(e) => setM((v) => ({ ...v, [side]: Number(e.target.value) }))} className="accent-[rgb(var(--rc-blueprint))]" />
        </Field>
      ))}
      <Scope selection={selection} />
      <Apply busy={busy} onClick={() => void edit('crop', { ...m, ...(selection.length ? { pages: pageSpec(selection) } : {}) }, [], 'Margins cropped.')}>Crop</Apply>
    </>
  );
}

function ProtectPanel({ busy, exportFile }: PanelProps) {
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const mismatch = again.length > 0 && again !== password;
  return (
    <>
      <Field label="Password">
        <input type="password" className="field-input min-h-11" value={password} maxLength={128} autoComplete="new-password" onChange={(e) => setPassword(e.target.value)} />
      </Field>
      <Field label="Type it again">
        <input type="password" className="field-input min-h-11" value={again} maxLength={128} autoComplete="new-password" onChange={(e) => setAgain(e.target.value)} />
      </Field>
      {mismatch && <p className="text-sm text-danger">The two passwords are not the same.</p>}
      <p className="text-sm text-ink-500">Downloads a protected copy (AES-256). M4OS does not keep the password, so keep it safe: a lost password cannot be recovered.</p>
      <Apply busy={busy} disabled={password.length < 4 || password !== again} onClick={() => void exportFile('protect', { password })}>
        {password.length < 4 ? 'Use at least 4 characters' : 'Download protected copy'}
      </Apply>
    </>
  );
}

function SanitizePanel({ busy, edit }: PanelProps) {
  return (
    <>
      <p className="text-sm text-ink-300">Removes the hidden author, software, dates and other details stored inside the file, before you send it outside the company. The pages do not change.</p>
      <Apply busy={busy} onClick={() => void edit('sanitize', {}, [], 'Hidden data removed.')}>Remove hidden data</Apply>
    </>
  );
}

function ComparePanel({ selection, pageCount, busy, insight, check, setInsight }: PanelProps) {
  const [files, setFiles] = useState<File[]>([]);
  const [page, setPage] = useState(selection[0] ?? 1);
  async function run() {
    const res = await check('compare', { page }, files);
    if (!res) return;
    setInsight({
      kind: 'compare',
      result: (res.result ?? {}) as Extract<Insight, { kind: 'compare' }>['result'],
      diffUrl: res.diffPng ? `data:image/png;base64,${res.diffPng}` : null,
    });
  }
  const r = insight?.kind === 'compare' ? insight : null;
  return (
    <>
      <FilePick label="Choose the other revision (PDF)" accept="application/pdf,.pdf" files={files} onFiles={(f) => setFiles(f.slice(0, 1))} />
      <Field label="Page to compare">
        <select className="field-input min-h-11" value={page} onChange={(e) => setPage(Number(e.target.value))}>
          {Array.from({ length: Math.max(pageCount, 1) }, (_, k) => k + 1).map((n) => <option key={n} value={n}>Page {n}</option>)}
        </select>
      </Field>
      <Apply busy={busy} disabled={!files.length} onClick={() => void run()}>Compare</Apply>
      {r && (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-3 gap-2 text-center">
            <Stat label="Changed" value={`${(r.result.diff_pixel_percent ?? 0).toFixed(1)}%`} tone={(r.result.diff_pixel_percent ?? 0) > 0 ? 'warn' : 'ok'} />
            <Stat label="Lines added" value={String(r.result.added_lines?.length ?? 0)} />
            <Stat label="Lines removed" value={String(r.result.removed_lines?.length ?? 0)} />
          </div>
          {r.diffUrl && <img src={r.diffUrl} alt={`Differences on page ${r.result.page_number ?? page}, marked in magenta`} className="w-full rounded-lg border border-base-600 bg-white" />}
          <LineList title="Added" lines={r.result.added_lines} />
          <LineList title="Removed" lines={r.result.removed_lines} />
        </div>
      )}
    </>
  );
}

function PreflightPanel({ busy, insight, check, setInsight }: PanelProps) {
  const r = insight?.kind === 'preflight' ? insight.result : null;
  return (
    <>
      <p className="text-sm text-ink-300">Checks fonts, picture sharpness, hidden data and protection before you print or submit.</p>
      <Apply busy={busy} onClick={() => void check('preflight', {}, []).then((res) => res && setInsight({ kind: 'preflight', result: (res.result ?? {}) as Extract<Insight, { kind: 'preflight' }>['result'] }))}>Run print check</Apply>
      {r && (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-2 text-center">
            <Stat label="Score" value={`${r.score ?? 0}/100`} tone={(r.score ?? 0) >= 85 ? 'ok' : 'warn'} />
            <Stat label="Issues" value={String(r.issues?.length ?? 0)} tone={r.issues?.length ? 'warn' : 'ok'} />
          </div>
          <LineList title="What to look at" lines={r.issues} empty="Nothing to fix. Ready to print." />
        </div>
      )}
    </>
  );
}

function ExportPanel({ busy, exportFile }: PanelProps) {
  const [kind, setKind] = useState<'export_docx' | 'export_md' | 'export_html' | 'to_images'>('export_docx');
  const [dpi, setDpi] = useState(150);
  const label = { export_docx: 'Word (.docx)', export_md: 'Markdown (.md)', export_html: 'Web page (.html)', to_images: 'Pictures (PNG)' }[kind];
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Chip on={kind === 'export_docx'} onClick={() => setKind('export_docx')}>Word</Chip>
        <Chip on={kind === 'export_md'} onClick={() => setKind('export_md')}>Markdown</Chip>
        <Chip on={kind === 'export_html'} onClick={() => setKind('export_html')}>Web page</Chip>
        <Chip on={kind === 'to_images'} onClick={() => setKind('to_images')}>Pictures</Chip>
      </div>
      {kind === 'to_images' && (
        <div className="flex flex-wrap gap-2">
          {[96, 150, 300].map((d) => <Chip key={d} on={dpi === d} onClick={() => setDpi(d)}>{d} dpi</Chip>)}
        </div>
      )}
      <p className="text-sm text-ink-500">{kind === 'to_images' ? 'One picture per page, in a ZIP when there are several.' : 'The text and layout come across; scanned pages carry no text.'}</p>
      <Apply busy={busy} onClick={() => void exportFile(kind, kind === 'to_images' ? { format: 'png', dpi } : {})}>Download {label}</Apply>
    </>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'ok' | 'warn' }) {
  return (
    <div className="rounded-lg bg-base-900 border border-base-700 p-2">
      <div className={`text-lg font-bold tabular-nums ${tone === 'ok' ? 'text-ok' : tone === 'warn' ? 'text-warn' : 'text-ink-100'}`}>{value}</div>
      <div className="text-xs text-ink-500">{label}</div>
    </div>
  );
}

function LineList({ title, lines, empty }: { title: string; lines?: string[]; empty?: string }) {
  if (!lines?.length) return empty ? <p className="text-sm text-ok">{empty}</p> : null;
  return (
    <div>
      <div className="text-sm font-semibold text-ink-300 mb-2">{title}</div>
      <ul className="text-sm text-ink-300 flex flex-col gap-2 max-h-48 overflow-y-auto">
        {lines.slice(0, 50).map((l, i) => <li key={i} className="break-words" dir="auto">{l}</li>)}
      </ul>
    </div>
  );
}
