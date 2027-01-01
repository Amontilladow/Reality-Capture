// The frame the three FORMA tools share: M4OS page header, six stages, and the live result beside the inputs.
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader } from '../../../components/layout/PageHeader';
import { StatusBadge } from '../../../components/ui/Badge';
import { StatTile } from '../../../components/ui/StatTile';
import type { Check, Status } from '../../../lib/forma/types';
import { FORMA_ART, useFormaFavicon } from '../brand';
import { ChecksTable, Utilisation, byUrgency, toneOf } from './ChecksTable';
import { Legend } from './Inputs';

const TOOLS = [
  { key: 'design', label: 'Slab formwork', short: 'Slab' },
  { key: 'walls', label: 'Walls and columns', short: 'Walls' },
  { key: 'scaffold', label: 'Access scaffold', short: 'Scaffold' },
];

export interface Stage {
  label: string;
  body: ReactNode;
}

export interface Outcome {
  overall: string;
  checks: Check[];
}

export interface WorkbenchProps {
  tool: string;
  name: string;
  actions: ReactNode;
  message?: string;
  /** null while the inputs cannot be designed; errors says why. */
  outcome: Outcome | null;
  errors: string[];
  metrics: [label: string, value: string][];
  missingCount: number;
  /** The input stages, in order. */
  stages: Stage[];
  /** Missing data and documents, shown in Verification. */
  missing: ReactNode;
  assumptions: ReactNode;
  results: ReactNode;
  onReport: () => void;
  /** Changes when another file is opened, so half-typed text is dropped. */
  version: number;
}

const COUNTS: [Status, 'danger' | 'warn' | 'ok' | undefined][] = [['FAIL', 'danger'], ['REVIEW', 'warn'], ['PASS', 'ok'], ['NOT CHECKED', undefined]];

const Errors = ({ errors }: { errors: string[] }) => (
  <div role="alert" className="panel p-4 border-danger/40">
    <h2 className="text-sm font-semibold text-danger mb-2">Cannot design yet</h2>
    {errors.map((e) => <p key={e} className="text-sm">{e}</p>)}
  </div>
);

export function Workbench({ tool, name, actions, message, outcome, errors, metrics, missingCount, stages, missing, assumptions, results, onReport, version }: WorkbenchProps) {
  useFormaFavicon();
  const [step, setStep] = useState(0);
  const labels = [...stages.map((s) => s.label), 'Verification', 'Results and report'];
  const verify = stages.length, last = labels.length - 1;
  const title = TOOLS.find((t) => t.key === tool)!.label;
  const bending = (outcome?.checks ?? []).filter((c) => /deflect/i.test(`${c.name} ${c.detail}`));
  const draft = <p className="text-xs text-ink-500">Draft only. FORMA does not approve or release temporary works: a qualified engineer must check and sign every output.</p>;

  return (
    <div>
      <PageHeader
        breadcrumbs={[{ label: 'Products', to: '/projects/products' }, { label: 'FORMA', to: '/projects/products/forma' }, { label: title }]}
        title={`FORMA ${title}`}
        brand={<span className="inline-flex items-center gap-2"><img src={FORMA_ART.emblem} alt="FORMA" className="h-6 w-6" />{title}</span>}
        actions={actions}
        tabs={(
          <nav aria-label="FORMA tools" className="flex gap-2 overflow-x-auto">
            {TOOLS.map((t) => (
              <Link key={t.key} to={`/projects/products/forma/${t.key}`} aria-current={t.key === tool ? 'page' : undefined}
                className={`shrink-0 whitespace-nowrap rounded-full border px-4 py-2 text-xs font-semibold ${t.key === tool ? 'border-blueprint text-ink-100' : 'border-base-600 text-ink-500 hover:text-ink-100'}`}><span className="sm:hidden">{t.short}</span><span className="hidden sm:inline">{t.label}</span></Link>
            ))}
          </nav>
        )}
      />

      <div className="p-4 sm:p-6 space-y-4">
        {message && <p className="panel p-4 text-sm text-warn" role="alert">{message}</p>}

        <ol className="flex overflow-x-auto border-b border-base-600" aria-label="Stages">
          {labels.map((label, i) => (
            <li key={label} className="shrink-0">
              <button type="button" aria-current={i === step ? 'step' : undefined} onClick={(e) => { setStep(i); e.currentTarget.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); }}
                className={`flex items-center gap-2 whitespace-nowrap border-b-2 -mb-px px-4 py-2 text-xs font-semibold ${i === step ? 'border-blueprint text-ink-100' : 'border-transparent text-ink-500 hover:text-ink-100'}`}>
                <span aria-hidden="true" className={`grid h-5 w-5 place-items-center rounded-full text-caption ${i === step ? 'bg-blueprint text-base-950' : 'bg-base-700'}`}>{i + 1}</span>
                {label}
              </button>
            </li>
          ))}
        </ol>

        <div className={step < verify ? 'grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start' : ''}>
          <section aria-label={labels[step]} className="space-y-4 min-w-0" key={version}>
            {step < verify && (
              <>
                <Legend />
                {stages[step].body}
              </>
            )}

            {step === verify && (
              <>
                {!outcome ? <Errors errors={errors} /> : (
                  <>
                    <div className="flex flex-wrap items-center gap-2" role="status">
                      <span className="text-sm font-semibold">Overall design status</span>
                      <StatusBadge tone={toneOf(outcome.overall)} label={outcome.overall} dot />
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {COUNTS.map(([s, tone]) => <StatTile key={s} size="compact" label={s} tone={tone} value={outcome.checks.filter((c) => c.status === s).length} />)}
                    </div>
                    <dl className="panel grid grid-cols-2 gap-4 p-4 sm:grid-cols-4">
                      {metrics.map(([label, value]) => <div key={label}><dt className="text-caption text-ink-500">{label}</dt><dd className="text-sm font-semibold tabular-nums">{value}</dd></div>)}
                    </dl>
                    <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
                      <div className="panel p-4">
                        <h2 className="text-sm font-semibold mb-2">Critical checks</h2>
                        <Utilisation checks={byUrgency(outcome.checks).slice(0, 6)} detail />
                      </div>
                      <div className="panel p-4">
                        <h2 className="text-sm font-semibold mb-2">Deflection</h2>
                        {bending.length
                          ? <Utilisation checks={byUrgency(bending)} detail />
                          : <p className="text-sm text-ink-500">None of these checks involves deflection.</p>}
                      </div>
                    </div>
                    <details className="panel p-4 fm-group"><summary>Full calculation breakdown ({outcome.checks.length} checks)</summary><ChecksTable checks={outcome.checks} /></details>
                  </>
                )}
                {missing}
                <details className="panel p-4 fm-group"><summary>Engineering assumptions and standard values</summary>{assumptions}</details>
              </>
            )}

            {step === last && (outcome ? results : <Errors errors={errors} />)}

            <div className="flex items-center justify-between gap-2 pt-2">
              <button type="button" className="btn-secondary" disabled={step === 0} onClick={() => setStep(step - 1)}>Back</button>
              {step < last
                ? <button type="button" className="btn-primary" onClick={() => setStep(step + 1)}>Next: {labels[step + 1]}</button>
                : <button type="button" className="btn-primary" disabled={!outcome} onClick={onReport}>Drawing and report</button>}
            </div>
            {draft}
          </section>

          {step < verify && (
            <aside aria-label="Live result" className="panel p-4 space-y-2 order-first lg:order-none lg:sticky lg:top-44">
              <div className="flex items-center justify-between gap-2" role="status">
                <h2 className="text-sm font-semibold min-w-0 break-words">{name}</h2>
                {outcome && <StatusBadge tone={toneOf(outcome.overall)} label={outcome.overall} dot />}
              </div>
              {!outcome ? errors.map((e) => <p key={e} className="text-xs text-danger">{e}</p>) : (
                <>
                  <dl className="hidden grid-cols-2 gap-x-4 gap-y-2 lg:grid">
                    {metrics.map(([label, value]) => <div key={label}><dt className="text-caption text-ink-500">{label}</dt><dd className="text-sm font-semibold tabular-nums">{value}</dd></div>)}
                  </dl>
                  <div className="hidden lg:block">
                    <h3 className="text-caption text-ink-500">Critical checks</h3>
                    <Utilisation checks={byUrgency(outcome.checks).slice(0, 4)} />
                  </div>
                </>
              )}
              {missingCount > 0 && <button type="button" className="btn-ghost h-8 w-full text-warn" onClick={() => setStep(verify)}>{missingCount} items still missing</button>}
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}
