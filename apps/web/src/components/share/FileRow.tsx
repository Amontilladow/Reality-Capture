import type { ReactNode } from 'react';
import { formatBytes } from '../../lib/share/crypto';

export function ProgressBar({ value, done = false, label }: { value: number; done?: boolean; label: string }) {
  const pct = Math.max(0, Math.min(1, value)) * 100;
  return (
    <div className="h-1 w-full rounded-full bg-base-600 overflow-hidden" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
      <div className={`h-full transition-[width] duration-200 motion-reduce:transition-none ${done ? 'bg-ok' : 'bg-signal'}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function FileRow({ name, size, detail, progress, done, action }: {
  name: string; size: number; detail?: string; progress?: number; done?: boolean; action?: ReactNode;
}) {
  return (
    <li className="rounded-md border border-base-600 bg-base-900 px-4 py-2 flex flex-col gap-2">
      <div className="flex items-center gap-4">
        <span className="flex-1 min-w-0 truncate text-sm font-medium text-ink-100" title={name}>{name}</span>
        <span className="text-xs text-ink-500 tabular-nums whitespace-nowrap">{detail ?? formatBytes(size)}</span>
        {action}
      </div>
      {progress !== undefined && <ProgressBar value={progress} done={done} label={`${name} progress`} />}
    </li>
  );
}
