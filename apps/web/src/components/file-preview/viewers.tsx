import { useEffect, useRef, useState, type ReactNode } from 'react';
import { marked } from 'marked';
import { renderAsync } from 'docx-preview';
import { useFileBytes } from './useFileBytes';
import { hardenLinks, sanitizeHtml } from './sanitize';
import type { SheetResult } from './spreadsheet.worker';

export function PreviewMessage({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'error' }) {
  return (
    <div className={`py-16 text-center text-sm ${tone === 'error' ? 'text-red-400' : 'text-ink-500'}`} role={tone === 'error' ? 'alert' : 'status'}>
      {children}
    </div>
  );
}

function useBytesOrMessage(url: string) {
  const state = useFileBytes(url);
  if (state.status === 'loading') return { node: <PreviewMessage>Loading…</PreviewMessage> };
  if (state.status === 'error') return { node: <PreviewMessage tone="error">{state.message}</PreviewMessage> };
  return { data: state.data };
}

// ── Word (.docx) ────────────────────────────────────────────────────────────
export function WordViewer({ url }: { url: string }) {
  const { data, node } = useBytesOrMessage(url);
  const bodyRef = useRef<HTMLDivElement>(null);
  const styleRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!data || !bodyRef.current || !styleRef.current) return;
    let cancelled = false;
    bodyRef.current.innerHTML = '';
    styleRef.current.innerHTML = '';
    renderAsync(data, bodyRef.current, styleRef.current, {
      className: 'eos-docx',
      inWrapper: true,
      ignoreLastRenderedPageBreak: true,
      useBase64URL: true,
      renderComments: false,
      experimental: false,
    })
      .then(() => { if (!cancelled && bodyRef.current) hardenLinks(bodyRef.current); })
      .catch((err: unknown) => { if (!cancelled) setError(err instanceof Error ? err.message : 'This Word document could not be read.'); });
    return () => { cancelled = true; };
  }, [data]);

  if (node) return node;
  if (error) return <PreviewMessage tone="error">{error}</PreviewMessage>;
  return (
    <div className="rounded-lg bg-white text-black overflow-auto max-h-[70dvh]">
      <div ref={styleRef} />
      <div ref={bodyRef} />
    </div>
  );
}

// ── Spreadsheets (.xlsx/.xls/.csv/.ods) ─────────────────────────────────────
export function SheetViewer({ url }: { url: string }) {
  const { data, node } = useBytesOrMessage(url);
  const [result, setResult] = useState<SheetResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(0);

  useEffect(() => {
    if (!data) return;
    setResult(null);
    setError(null);
    setActive(0);
    const worker = new Worker(new URL('./spreadsheet.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ ok: boolean; result?: SheetResult; error?: string }>) => {
      if (e.data.ok && e.data.result) {
        setResult({ sheets: e.data.result.sheets.map((s) => ({ ...s, html: sanitizeHtml(s.html) })) });
      } else {
        setError(e.data.error ?? 'This spreadsheet could not be read.');
      }
      worker.terminate();
    };
    worker.onerror = () => { setError('This spreadsheet could not be read.'); worker.terminate(); };
    // Copy, so a re-render can't find the buffer already transferred away.
    const copy = data.slice(0);
    worker.postMessage(copy, [copy]);
    return () => worker.terminate();
  }, [data]);

  if (node) return node;
  if (error) return <PreviewMessage tone="error">{error}</PreviewMessage>;
  if (!result) return <PreviewMessage>Reading spreadsheet…</PreviewMessage>;
  if (result.sheets.length === 0) return <PreviewMessage>This spreadsheet has no sheets.</PreviewMessage>;
  const sheet = result.sheets[Math.min(active, result.sheets.length - 1)];
  return (
    <div className="space-y-2">
      {result.sheets.length > 1 && (
        <div className="flex gap-1 overflow-x-auto" role="tablist" aria-label="Sheets">
          {result.sheets.map((s, i) => (
            <button
              key={s.name + i}
              role="tab"
              aria-selected={i === active}
              onClick={() => setActive(i)}
              className={`px-3 py-1.5 text-xs rounded-md whitespace-nowrap ${i === active ? 'bg-blueprint text-white' : 'bg-base-700 text-ink-300 hover:text-ink-100'}`}
            >
              {s.name}
            </button>
          ))}
        </div>
      )}
      {sheet.truncated && <p className="text-xs text-ink-500">Showing the first 2,000 rows. Download the file to see the rest.</p>}
      <div
        className="eos-sheet overflow-auto max-h-[65dvh] rounded-lg border border-base-600 text-xs"
        dangerouslySetInnerHTML={{ __html: sheet.html }}
      />
    </div>
  );
}

// ── Markdown and plain text ─────────────────────────────────────────────────
const MAX_TEXT_CHARS = 2_000_000;

function decode(data: ArrayBuffer) {
  const text = new TextDecoder('utf-8', { fatal: false }).decode(data);
  return text.length > MAX_TEXT_CHARS ? { text: text.slice(0, MAX_TEXT_CHARS), truncated: true } : { text, truncated: false };
}

export function MarkdownViewer({ url }: { url: string }) {
  const { data, node } = useBytesOrMessage(url);
  if (node) return node;
  const { text } = decode(data!);
  const html = sanitizeHtml(marked.parse(text, { async: false, gfm: true }) as string);
  return <article className="eos-prose max-w-none overflow-auto max-h-[70dvh]" dangerouslySetInnerHTML={{ __html: html }} />;
}

export function TextViewer({ url }: { url: string }) {
  const { data, node } = useBytesOrMessage(url);
  if (node) return node;
  const { text, truncated } = decode(data!);
  return (
    <div className="space-y-2">
      {truncated && <p className="text-xs text-ink-500">This file is long; only the beginning is shown.</p>}
      <pre className="text-xs leading-relaxed whitespace-pre-wrap break-words font-mono bg-base-900 rounded-lg p-4 overflow-auto max-h-[70dvh]">{text}</pre>
    </div>
  );
}
