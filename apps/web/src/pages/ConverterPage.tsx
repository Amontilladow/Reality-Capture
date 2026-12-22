import { useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '../components/layout/PageHeader';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { formatBytes } from '../lib/format';
import { apiErrorMessage } from '../lib/api/client';
import {
  CONVERT_MAX_UPLOAD_BYTES, CONVERT_MAX_UPLOAD_MB, convertFile, formatOfFile, getConvertFormats, getConvertTargets,
  saveConverted, type ConvertFormat, type ConvertedFile,
} from '../lib/api/convert.api';

// Magical converter (Toolbox): one file in, another format out, using Filee (MIT, github.com/KnifeLemon/Filee) on
// the M4OS server. The list of formats a file can become always comes from the installed converter, so the page
// never offers a conversion the server cannot do.

const FILEE_URL = 'https://github.com/KnifeLemon/Filee';

// The formats people pick most, shown first when the file can become them.
const COMMON = ['pdf', 'dwg', 'dxf', 'png', 'jpg', 'webp', 'svg', 'docx', 'xlsx', 'csv', 'pptx', 'txt', 'html', 'geojson', 'kml', 'zip'];

const CATEGORY_LABEL: Record<string, string> = {
  pdf: 'PDF', cad: 'Drawings (CAD)', image: 'Pictures', vector: 'Vector graphics', document: 'Documents',
  spreadsheet: 'Spreadsheets', presentation: 'Presentations', geo: 'Maps (GIS)', model3d: '3D models', data: 'Data',
  text: 'Text', ebook: 'eBooks', archive: 'Archives', font: 'Fonts', subtitle: 'Subtitles', audio: 'Audio', video: 'Video',
  hwp: 'Hangul documents',
};
const CATEGORY_ORDER = Object.keys(CATEGORY_LABEL);

type Stage = { kind: 'idle' } | { kind: 'uploading'; fraction: number } | { kind: 'converting' } | { kind: 'done'; result: ConvertedFile };

function categoryLabel(category: string): string {
  return CATEGORY_LABEL[category] ?? 'Other';
}

function grouped(targets: ConvertFormat[]): { category: string; formats: ConvertFormat[] }[] {
  const groups = new Map<string, ConvertFormat[]>();
  for (const t of targets) groups.set(t.category, [...(groups.get(t.category) ?? []), t]);
  const rank = (c: string) => (CATEGORY_ORDER.includes(c) ? CATEGORY_ORDER.indexOf(c) : CATEGORY_ORDER.length);
  return [...groups.entries()].sort((a, b) => rank(a[0]) - rank(b[0])).map(([category, formats]) => ({ category, formats }));
}

function FormatChip({ format, selected, onSelect }: { format: ConvertFormat; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={`min-h-10 min-w-16 px-4 rounded-lg border text-sm font-semibold tabular-nums transition-colors ${
        selected ? 'border-blueprint bg-blueprint/15 text-ink-100' : 'border-base-600 bg-base-900 text-ink-300 hover:border-blueprint hover:text-ink-100'
      }`}
    >
      {format.name}
    </button>
  );
}

export default function ConverterPage() {
  const [file, setFile] = useState<File | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [stage, setStage] = useState<Stage>({ kind: 'idle' });
  const [error, setError] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const formatsQuery = useQuery({ queryKey: ['tools', 'convert', 'formats'], queryFn: getConvertFormats, staleTime: 10 * 60_000 });
  const formats = formatsQuery.data?.formats ?? [];
  const source = file && formats.length > 0 ? formatOfFile(formats, file.name) : null;
  const targetsQuery = useQuery({
    queryKey: ['tools', 'convert', 'targets', source?.id],
    queryFn: () => getConvertTargets(source!.id),
    enabled: Boolean(source),
    staleTime: 10 * 60_000,
  });
  const targets = useMemo(() => targetsQuery.data?.targets ?? [], [targetsQuery.data]);
  const common = useMemo(() => COMMON.map((id) => targets.find((t) => t.id === id)).filter((t): t is ConvertFormat => Boolean(t)), [targets]);
  const groups = useMemo(() => grouped(targets), [targets]);
  const chosen = targets.find((t) => t.id === target) ?? null;
  const busy = stage.kind === 'uploading' || stage.kind === 'converting';

  function choose(files: FileList | File[] | null) {
    const next = files?.[0];
    if (!next) return;
    setError('');
    setStage({ kind: 'idle' });
    setTarget(null);
    setShowAll(false);
    if (next.size > CONVERT_MAX_UPLOAD_BYTES) {
      setFile(null);
      setError(`${next.name} is ${formatBytes(next.size)}, over the ${CONVERT_MAX_UPLOAD_MB} MB limit for the converter.`);
      return;
    }
    setFile(next);
  }

  function reset() {
    setFile(null);
    setTarget(null);
    setStage({ kind: 'idle' });
    setError('');
    if (input.current) input.current.value = '';
  }

  async function run() {
    if (!file || !target) return;
    setError('');
    try {
      const result = await convertFile(file, target, (kind, fraction) =>
        setStage(kind === 'uploading' ? { kind, fraction: fraction ?? 0 } : { kind }));
      setStage({ kind: 'done', result });
      saveConverted(result);
    } catch (err) {
      setStage({ kind: 'idle' });
      setError(err instanceof Error ? err.message : apiErrorMessage(err));
    }
  }

  const unavailable = formatsQuery.data?.available === false;

  return (
    <div className="flex flex-col">
      <PageHeader
        eyebrow="Toolbox"
        title="Magical converter"
        subtitle="Turn drawings, PDFs, pictures, documents, spreadsheets and map files into another format."
      />
      <div className="p-4 sm:p-6 flex flex-col items-center">
        <div className="w-full max-w-2xl flex flex-col gap-4">
          {formatsQuery.isError && <Alert tone="danger" title="The converter could not be reached">{apiErrorMessage(formatsQuery.error)}</Alert>}
          {unavailable && <Alert tone="warning" title="The converter is not installed yet">It is being set up on the server. Please try again after the next update.</Alert>}
          {error && <Alert tone="danger" title="Not converted" onDismiss={() => setError('')}>{error}</Alert>}

          <div className="panel p-4 sm:p-6 flex flex-col gap-6">
            {!file ? (
              <label
                className={`flex flex-col items-center gap-2 text-center rounded-card border-2 border-dashed px-4 py-12 cursor-pointer transition-colors bg-base-900 ${dragOver ? 'border-blueprint' : 'border-base-600 hover:border-blueprint'} ${unavailable ? 'pointer-events-none opacity-60' : ''}`}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => { e.preventDefault(); setDragOver(false); choose(e.dataTransfer.files); }}
              >
                <input ref={input} type="file" className="sr-only" disabled={unavailable} onChange={(e) => choose(e.target.files)} />
                <svg aria-hidden="true" viewBox="0 0 24 24" className="w-9 h-9 text-blueprint" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4 8h12l-3-3M20 16H8l3 3" />
                  <path d="M19 3.5l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6zM5 17.5l.5 1 1 .5-1 .5-.5 1-.5-1-1-.5 1-.5z" />
                </svg>
                <span className="text-base font-semibold text-ink-100">Drop a file here or tap to choose</span>
                <span className="text-sm text-ink-500">DWG, DXF, PDF, HEIC, JPG, PNG, Word, Excel, PowerPoint, CSV, KML and many more. Up to {CONVERT_MAX_UPLOAD_MB} MB.</span>
              </label>
            ) : (
              <div className="flex items-start gap-4">
                <div className="w-12 h-12 shrink-0 rounded-lg bg-base-800 border border-base-600 flex items-center justify-center text-xs font-bold text-blueprint tabular-nums">
                  {(source?.name ?? '?').slice(0, 5)}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-base font-semibold text-ink-100 break-words" dir="auto">{file.name}</div>
                  <div className="text-sm text-ink-500">
                    {formatBytes(file.size)}{source ? ` · ${source.name} · ${categoryLabel(source.category)}` : ''}
                  </div>
                </div>
                <Button variant="ghost" onClick={reset} disabled={busy}>Change file</Button>
              </div>
            )}

            {file && formats.length > 0 && !source && (
              <Alert tone="warning" title="This type of file is not supported">The converter does not read this kind of file. Check the file name ends with its usual extension, such as .dwg or .pdf.</Alert>
            )}
            {source && targetsQuery.isLoading && <p className="text-sm text-ink-500">Finding what this file can become…</p>}
            {source && targetsQuery.isError && <Alert tone="danger">{apiErrorMessage(targetsQuery.error)}</Alert>}
            {source && targetsQuery.isSuccess && targets.length === 0 && (
              <Alert tone="warning" title={`${source.name} files cannot be converted here yet`}>This server does not have the extra engine this kind of file needs.</Alert>
            )}

            {source && targets.length > 0 && stage.kind !== 'done' && (
              <div className="flex flex-col gap-4">
                <div className="text-eyebrow font-semibold uppercase tracking-[0.12em] text-ink-500">Convert to</div>
                {common.length > 0 && !showAll && (
                  <div className="flex flex-wrap gap-2">
                    {common.map((t) => <FormatChip key={t.id} format={t} selected={t.id === target} onSelect={() => setTarget(t.id)} />)}
                  </div>
                )}
                {(showAll || common.length === 0) ? (
                  <div className="flex flex-col gap-4">
                    {groups.map((g) => (
                      <div key={g.category} className="flex flex-col gap-2">
                        <div className="text-sm font-semibold text-ink-300">{categoryLabel(g.category)}</div>
                        <div className="flex flex-wrap gap-2">
                          {g.formats.map((t) => <FormatChip key={t.id} format={t} selected={t.id === target} onSelect={() => setTarget(t.id)} />)}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <button type="button" className="self-start text-sm font-semibold text-blueprint hover:underline min-h-10" onClick={() => setShowAll(true)}>
                    Show all {targets.length} formats
                  </button>
                )}
                {/* Stays in view at the bottom of the screen while the full list of formats is open. */}
                <div className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] md:bottom-0 -mx-4 sm:-mx-6 px-4 sm:px-6 py-4 bg-base-800/95 backdrop-blur border-t border-base-600/60 flex flex-col gap-2">
                <Button onClick={() => void run()} loading={busy} disabled={!chosen} className="w-full sm:w-auto sm:self-start justify-center min-h-11">
                  {stage.kind === 'uploading' ? `Uploading ${Math.round(stage.fraction * 100)}%`
                    : stage.kind === 'converting' ? 'Converting…'
                      : chosen ? `Convert to ${chosen.name}` : 'Choose a format'}
                </Button>
                {busy && <p className="text-sm text-ink-500">Large drawings and PDFs can take up to a few minutes.</p>}
                </div>
              </div>
            )}

            {stage.kind === 'done' && file && chosen && (
              <div className="flex flex-col gap-4">
                <Alert tone="success" title="Converted">
                  <span dir="auto" className="break-words">{stage.result.filename}</span>
                  {' · '}{formatBytes(stage.result.blob.size)}
                  {stage.result.files > 1 && ` · ${stage.result.files} files in one ZIP`}
                </Alert>
                <div className="flex flex-col sm:flex-row gap-2">
                  <Button onClick={() => saveConverted(stage.result)} className="justify-center min-h-11">Download {stage.result.files > 1 ? 'ZIP' : chosen.name}</Button>
                  <Button variant="secondary" onClick={() => { setStage({ kind: 'idle' }); setTarget(null); }} className="justify-center min-h-11">Convert to another format</Button>
                  <Button variant="secondary" onClick={reset} className="justify-center min-h-11">Convert another file</Button>
                </div>
              </div>
            )}
          </div>

          <p className="text-xs text-ink-500 text-center">
            Your file is deleted from the server as soon as it is converted. Powered by{' '}
            <a href={FILEE_URL} target="_blank" rel="noopener noreferrer" className="text-blueprint hover:underline">Filee</a>
            , open source under the MIT licence.
          </p>
        </div>
      </div>
    </div>
  );
}
