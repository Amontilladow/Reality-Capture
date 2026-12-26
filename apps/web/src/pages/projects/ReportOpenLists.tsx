import type { ReportKpis } from '../../lib/api/reports.api';
import { RegisterList, RegisterRow, shortStatusCode } from '../../components/ui/Register';
import { ISSUE_STATUS_TONE } from '../../lib/status-tone';
import { STATUS_LABELS, PRIORITY_LABELS } from '../../lib/constants/issue-constants';
import { SNAG_STATUS_LABELS, SNAG_PRIORITY_LABELS } from '../../lib/constants/snagging-constants';
import { QAQC_STATUS_LABELS, QAQC_RECORD_TYPE_SHORT_LABELS } from '../../lib/constants/qaqc-constants';
import type { QaqcStatus, QaqcRecordType } from '../../lib/api/qaqc-records.api';

// The open-record lists under the Reports page's module sections.

/** Open issues: a register on a phone, a table from md up; a row opens the issue. */
export function ReportOpenIssues({ items, onOpen }: { items: ReportKpis['issues']['openList']; onOpen: (issueId: string) => void }) {
  return (
    <>
    <div className="md:hidden">
      <RegisterList label="Open issues">
        {items.map((item) => {
          const label = STATUS_LABELS[item.status as keyof typeof STATUS_LABELS] ?? item.status;
          return (
            <RegisterRow
              key={item.id}
              code={shortStatusCode(label)} codeLabel={label} tone={ISSUE_STATUS_TONE[item.status as keyof typeof ISSUE_STATUS_TONE] ?? 'neutral'}
              number={item.issueNumber ?? item.id.slice(0, 8)} title={item.title}
              meta={{ top: PRIORITY_LABELS[item.priority as keyof typeof PRIORITY_LABELS] ?? item.priority, bottom: item.assignedToName ?? 'Unassigned' }}
              onOpen={() => onOpen(item.id)}
            />
          );
        })}
      </RegisterList>
    </div>
    <div className="hidden md:block panel tick-frame overflow-x-auto" tabIndex={0}>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-ink-500 border-b border-base-600">
            <th className="px-4 py-2 font-medium">Number</th>
            <th className="px-4 py-2 font-medium">Title</th>
            <th className="px-4 py-2 font-medium">Status</th>
            <th className="px-4 py-2 font-medium">Priority</th>
            <th className="px-4 py-2 font-medium">Assigned to</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id} className="border-b border-base-700/60 last:border-0">
              <td className="px-4 py-2 font-mono text-xs text-ink-500">{item.issueNumber ?? item.id.slice(0, 8)}</td>
              <td className="px-4 py-2">{item.title}</td>
              <td className="px-4 py-2 text-ink-300">{STATUS_LABELS[item.status as keyof typeof STATUS_LABELS] ?? item.status}</td>
              <td className="px-4 py-2 text-ink-300">{PRIORITY_LABELS[item.priority as keyof typeof PRIORITY_LABELS] ?? item.priority}</td>
              <td className="px-4 py-2 text-ink-500">{item.assignedToName ?? 'Unassigned'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    </>
  );
}

/** Open snag items. */
export function ReportOpenSnags({ items }: { items: ReportKpis['snagging']['openList'] }) {
  return (
    <div className="panel tick-frame overflow-x-auto" tabIndex={0}>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-ink-500 border-b border-base-600">
            <th className="px-4 py-2 font-medium">Number</th>
            <th className="px-4 py-2 font-medium">Title</th>
            <th className="px-4 py-2 font-medium">Trade</th>
            <th className="px-4 py-2 font-medium">Status</th>
            <th className="px-4 py-2 font-medium">Priority</th>
            <th className="px-4 py-2 font-medium">Assigned to</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id} className="border-b border-base-700/60 last:border-0">
              <td className="px-4 py-2 font-mono text-xs text-ink-500">{item.snagNumber ?? item.id.slice(0, 8)}</td>
              <td className="px-4 py-2">{item.title}</td>
              <td className="px-4 py-2 text-ink-300">{item.trade ?? '—'}</td>
              <td className="px-4 py-2 text-ink-300">{SNAG_STATUS_LABELS[item.status as keyof typeof SNAG_STATUS_LABELS] ?? item.status}</td>
              <td className="px-4 py-2 text-ink-300">{SNAG_PRIORITY_LABELS[item.priority as keyof typeof SNAG_PRIORITY_LABELS] ?? item.priority}</td>
              <td className="px-4 py-2 text-ink-500">{item.assignedToName ?? 'Unassigned'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Open NCR/SOR/WIR/MIR records. */
export function ReportOpenQaqcRecords({ items }: { items: ReportKpis['qaqc']['openList'] }) {
  return (
    <div className="panel tick-frame overflow-x-auto" tabIndex={0}>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-ink-500 border-b border-base-600">
            <th className="px-4 py-2 font-medium">Number</th>
            <th className="px-4 py-2 font-medium">Type</th>
            <th className="px-4 py-2 font-medium">Subject</th>
            <th className="px-4 py-2 font-medium">Status</th>
            <th className="px-4 py-2 font-medium">Priority</th>
            <th className="px-4 py-2 font-medium">Assigned to</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id} className="border-b border-base-700/60 last:border-0">
              <td className="px-4 py-2 font-mono text-xs text-ink-500">{item.recordNumber ?? item.id.slice(0, 8)}</td>
              <td className="px-4 py-2 text-ink-300 font-medium">{QAQC_RECORD_TYPE_SHORT_LABELS[item.recordType as QaqcRecordType] ?? item.recordType}</td>
              <td className="px-4 py-2">{item.subject}</td>
              <td className="px-4 py-2 text-ink-300">{QAQC_STATUS_LABELS[item.status as QaqcStatus] ?? item.status}</td>
              <td className="px-4 py-2 text-ink-300">{PRIORITY_LABELS[item.priority as keyof typeof PRIORITY_LABELS] ?? item.priority}</td>
              <td className="px-4 py-2 text-ink-500">{item.assignedToName ?? 'Unassigned'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
