import { useState } from 'react';
import aDownload from 'react-useanimations/lib/download';
import aOpen from 'react-useanimations/lib/arrowUpRight';
import { downloadIssuePdf, downloadIssueXls, type IssueListItem } from '../../lib/api/issues.api';
import {
  STATUS_LABELS, PRIORITY_LABELS, ISSUE_DISCIPLINE_LABELS, formatDeadline, getDeadlineTimer,
} from '../../lib/constants/issue-constants';
import { ISSUE_STATUS_TONE, ISSUE_PRIORITY_TONE } from '../../lib/status-tone';
import { StatusBadge } from '../../components/ui/Badge';
import { apiErrorMessage } from '../../lib/api/client';
import { RecordList, RecordRow } from '../../components/ui/RecordRow';
import { Menu } from '../../components/ui/Menu';
import { DotsIcon } from '../../components/ui/icons';
import type { IssueFilters } from './useIssueFilters';

// The Issues list itself: the desktop table and the phone register.
export function IssueListView({ projectId, desktop, issuesWithLocation, sections, showSectionHeaders, filters, setViewIssueId }: {
  projectId: string;
  desktop: boolean;
  issuesWithLocation: IssueListItem[];
  sections: { key: string; label: string; issues: IssueListItem[] }[];
  showSectionHeaders: boolean;
  filters: IssueFilters;
  setViewIssueId: (id: string | null) => void;
}) {
  const { selectedIds, setSelectedIds, toggleSelect, mobileSelecting, setMobileSelecting } = filters;
  const allSelected = issuesWithLocation.length > 0 && selectedIds.size === issuesWithLocation.length;
  const toggleSelectAll = () => filters.toggleSelectAll(issuesWithLocation.map((r) => r.id));

  return desktop ? (
    <div className="panel overflow-hidden" role="table" aria-label="Issues">
      <div role="row" className="flex items-center gap-4 pl-6 pr-2 h-11 border-b border-ink-100/10 text-eyebrow font-medium uppercase text-ink-500">
        <span role="columnheader" className="w-5">
          <input type="checkbox" aria-label={`Select all ${issuesWithLocation.length} issues`} checked={allSelected} onChange={toggleSelectAll} />
        </span>
        <span role="columnheader" className="flex-1">Issue</span>
        <span role="columnheader" className="w-28">Priority</span>
        <span role="columnheader" className="w-40">Status</span>
        <span role="columnheader" className="w-44">Assignee</span>
        <span role="columnheader" className="w-36">Due</span>
        <span role="columnheader" className="w-10"><span className="sr-only">Actions</span></span>
      </div>
      {sections.map((section) => (
        <div key={section.key} role="rowgroup">
          {showSectionHeaders && (
            <div className="px-6 py-2 bg-ink-100/[0.03] border-b border-ink-100/10 text-xs font-semibold text-ink-300">
              {section.label} <span className="ml-2 font-normal text-ink-500">{section.issues.length}</span>
            </div>
          )}
          {section.issues.map((issue) => (
            <IssueRow
              key={issue.id}
              projectId={projectId}
              issue={issue}
              selected={selectedIds.has(issue.id)}
              onToggleSelect={() => toggleSelect(issue.id)}
              onOpen={() => setViewIssueId(issue.id)}
            />
          ))}
        </div>
      ))}
    </div>
  ) : (
    <div className="space-y-4">
      <div className="flex items-center justify-end px-2">
        <button
          onClick={() => { setMobileSelecting((s) => !s); if (mobileSelecting) setSelectedIds(new Set()); }}
          className="text-xs font-medium text-ink-500 hover:text-ink-100"
        >
          {mobileSelecting ? 'Cancel' : 'Select'}
        </button>
      </div>
      {sections.map((section) => (
        <div key={section.key}>
          {showSectionHeaders && <div className="text-xs font-semibold text-ink-300 px-2 py-2">{section.label}</div>}
          <IssueRecordList
            label={section.label}
            issues={section.issues}
            onOpen={setViewIssueId}
            selecting={mobileSelecting}
            selectedIds={selectedIds}
            onToggleSelect={toggleSelect}
          />
        </div>
      ))}
    </div>
  );
}

// Phones: the compact two-line register (see RecordRow).
function IssueRecordList({ label, issues, onOpen, selecting, selectedIds, onToggleSelect }: {
  label: string;
  issues: IssueListItem[];
  onOpen: (id: string) => void;
  selecting?: boolean;
  selectedIds?: Set<string>;
  onToggleSelect?: (id: string) => void;
}) {
  return (
    <RecordList label={label}>
      {issues.map((issue) => {
        const timer = getDeadlineTimer(issue.deadline, issue.status);
        const where = issue.locationName && issue.locationName.trim().toLowerCase() !== issue.title.trim().toLowerCase() ? issue.locationName : undefined;
        const isSelected = selectedIds?.has(issue.id) ?? false;
        return (
          <RecordRow
            key={issue.id}
            lead={selecting ? (
              <span
                aria-hidden="true"
                className={`w-5 h-5 rounded border-2 flex items-center justify-center shrink-0 ${
                  isSelected ? 'bg-blueprint border-blueprint' : 'border-ink-500/60'
                }`}
              >
                {isSelected && (
                  <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 text-white" fill="none" stroke="currentColor" strokeWidth="3">
                    <path d="M5 13l4 4L19 7" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </span>
            ) : undefined}
            marker={PRIORITY_MARKER[issue.priority]}
            title={issue.title}
            meta={[
              issue.issueNumber ?? issue.id.slice(0, 8),
              issue.status === 'open' ? undefined : STATUS_LABELS[issue.status],
              PRIORITY_LABELS[issue.priority],
              issue.discipline ? ISSUE_DISCIPLINE_LABELS[issue.discipline] : undefined,
              where,
            ].filter(Boolean).join(' · ')}
            due={timer.label}
            dueTone={timer.state === 'overdue' ? 'danger' : timer.state === 'warn' ? 'warn' : 'muted'}
            owner={issue.assignedToName ?? undefined}
            onClick={() => (selecting ? onToggleSelect?.(issue.id) : onOpen(issue.id))}
          />
        );
      })}
    </RecordList>
  );
}

// Severity bar colour per priority; the priority is also named in its own
// column, so colour is never the only signal.
const PRIORITY_MARKER: Record<IssueListItem['priority'], string> = {
  critical: 'bg-danger',
  high: 'bg-high',
  medium: 'bg-warn',
  low: 'bg-base-600',
};

const DUE_TONE: Record<string, string> = {
  overdue: 'text-danger',
  warn: 'text-warn',
  ok: 'text-ink-300',
  closed: 'text-ink-500',
};

// "Building · Level · Location", without repeating a location that just
// restates the title.
function issueWhere(issue: IssueListItem): string {
  const location = issue.locationName && issue.locationName.trim().toLowerCase() !== issue.title.trim().toLowerCase() ? issue.locationName : undefined;
  return [issue.buildingName, issue.levelName, location].filter(Boolean).join(' · ');
}

// One issue: the title reads first (up to two lines), with its number,
// location and discipline under it; then priority, status, assignee and
// due date in their own columns, and a ⋯ menu for quick actions.
function IssueRow({
  projectId, issue, selected, onToggleSelect, onOpen,
}: {
  projectId: string;
  issue: IssueListItem;
  selected: boolean;
  onToggleSelect: () => void;
  onOpen: () => void;
}) {
  const timer = getDeadlineTimer(issue.deadline, issue.status);
  const where = issueWhere(issue);
  const number = issue.issueNumber ?? issue.id.slice(0, 8);
  const [downloadError, setDownloadError] = useState('');

  async function download(kind: 'pdf' | 'xls') {
    setDownloadError('');
    try {
      if (kind === 'pdf') await downloadIssuePdf(projectId, issue.id, `${number}.pdf`);
      else await downloadIssueXls(projectId, issue.id, `${number}.xlsx`);
    } catch (err) {
      setDownloadError(apiErrorMessage(err));
    }
  }

  return (
    <div role="row" className={`relative flex items-center gap-4 pl-6 pr-2 py-4 border-b border-ink-100/10 last:border-b-0 transition-colors hover:bg-ink-100/[0.03] ${selected ? 'bg-blueprint/5' : ''}`}>
      <span aria-hidden="true" className={`absolute left-0 top-4 bottom-4 w-1 rounded-r-full ${PRIORITY_MARKER[issue.priority]}`} />
      <span role="cell" className="w-5 shrink-0">
        <input type="checkbox" aria-label={`Select issue ${number}`} checked={selected} onChange={onToggleSelect} />
      </span>
      <span role="cell" className="flex-1 min-w-0">
      <button type="button" onClick={onOpen} className="block w-full text-left">
        <span className="block text-sm font-semibold text-ink-100 line-clamp-2">{issue.title}</span>
        <span className="mt-0 flex items-center gap-2 text-xs text-ink-500 min-w-0">
          <span className="font-mono text-ink-300 shrink-0">{number}</span>
          {issue.discipline && ISSUE_DISCIPLINE_LABELS[issue.discipline] && (<><span aria-hidden="true">·</span><span className="shrink-0">{ISSUE_DISCIPLINE_LABELS[issue.discipline]}</span></>)}
          {/* Location last, so it is what shortens when space runs out. */}
          {where && (<><span aria-hidden="true">·</span><PinIcon /><span className="truncate">{where}</span></>)}
        </span>
        {downloadError && <span className="block mt-0 text-xs text-danger">{downloadError}</span>}
      </button>
      </span>
      <span role="cell" className="w-28 shrink-0"><StatusBadge tone={ISSUE_PRIORITY_TONE[issue.priority]} label={PRIORITY_LABELS[issue.priority]} /></span>
      <span role="cell" className="w-40 shrink-0"><StatusBadge tone={ISSUE_STATUS_TONE[issue.status]} label={STATUS_LABELS[issue.status]} /></span>
      <span role="cell" className="w-44 shrink-0"><Assignee name={issue.assignedToName} /></span>
      <span role="cell" className="w-36 shrink-0">
        <span className={`block text-xs font-medium ${DUE_TONE[timer.state] ?? 'text-ink-300'}`}>{timer.state === 'overdue' ? timer.label : formatDeadline(issue.deadline)}</span>
        {timer.state !== 'overdue' && timer.state !== 'closed' && issue.deadline && <span className="block text-xs text-ink-500">{timer.label} left</span>}
      </span>
      <span role="cell" className="w-10 shrink-0">
        <Menu
          label={`Actions for ${number}`}
          buttonClassName="w-10 h-10 rounded-lg grid place-items-center text-ink-300 hover:bg-ink-100/5 hover:text-ink-100"
          buttonContent={<DotsIcon />}
          sections={[
            { items: [{ label: 'Open issue', anim: aOpen, onSelect: onOpen }] },
            {
              heading: 'Download',
              items: [
                { label: 'PDF report', anim: aDownload, onSelect: () => download('pdf') },
                { label: 'Excel (XLS)', anim: aDownload, onSelect: () => download('xls') },
              ],
            },
          ]}
        />
      </span>
    </div>
  );
}

// An initial "avatar" and the name, or a muted "Unassigned".
function Assignee({ name }: { name?: string }) {
  if (!name) return <span className="text-xs text-ink-500">Unassigned</span>;
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('');
  return (
    <span className="flex items-center gap-2 min-w-0">
      <span className="w-8 h-8 rounded-full grid place-items-center shrink-0 bg-ink-100/10 ring-1 ring-ink-100/15 text-eyebrow font-semibold text-ink-100">{initials}</span>
      <span className="text-xs text-ink-300 truncate">{name}</span>
    </span>
  );
}

function PinIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M12 21s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z" strokeLinejoin="round" /><circle cx="12" cy="9" r="2.5" />
    </svg>
  );
}
