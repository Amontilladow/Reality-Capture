import { apiErrorMessage } from '../../lib/api/client';
import { ActivitySummarySection } from './ActivitySummarySection';
import { ScreenshotsPanel } from './ScreenshotsPanel';
import { UnattributedActivityPanel } from './UnattributedActivityPanel';
import { roleLabel } from './workforce-format';
import type { WorkforceActivity } from './useWorkforceActivity';

// The Workforce page's Activity tab. The data and the selected person live in
// useWorkforceActivity(), owned by the page; this only lays them out.
export function ActivityTab({ activity, isCompanyAdmin, currentUserId, onAddPc }: {
  activity: WorkforceActivity;
  isCompanyAdmin: boolean;
  currentUserId: string | undefined;
  onAddPc: () => void;
}) {
  const {
    from, to, selectedUserId, setSelectedUserId, isSelf, selectedMember,
    teamQuery, summaryQuery, productivityQuery, privacyQuery, devicesQuery, enrolledPcs,
    summary, score, scoreValue, unattributed,
  } = activity;
  return (
    <>
      {isCompanyAdmin && devicesQuery.isSuccess && enrolledPcs === 0 && (
        <div className="panel tick-frame p-4 flex flex-wrap items-center gap-4" role="status">
          <p className="text-sm text-ink-300 mr-auto">
            No PC is enrolled yet, so no activity or screenshots can be recorded. They come only from the M4OS Workforce Agent on
            each employee&apos;s Windows PC, not from using the website.
          </p>
          <button className="btn-primary" onClick={onAddPc}>Add a PC</button>
        </div>
      )}
      {teamQuery.data && teamQuery.data.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-display text-base font-bold tracking-tight text-ink-100">Team</h2>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => setSelectedUserId(null)}
              className={`px-4 py-2 rounded text-xs border ${isSelf ? 'border-blueprint text-blueprint bg-blueprint/10' : 'border-base-600 text-ink-300 hover:bg-base-700'}`}
            >
              Me
            </button>
            {teamQuery.data.map((member) => (
              <button
                key={member.userId}
                onClick={() => setSelectedUserId(member.userId)}
                className={`px-4 py-2 rounded text-xs border ${selectedUserId === member.userId ? 'border-blueprint text-blueprint bg-blueprint/10' : 'border-base-600 text-ink-300 hover:bg-base-700'}`}
              >
                {member.name} <span className="text-ink-500">· {roleLabel(member.companyRole)}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {privacyQuery.data && (
        <p className="text-xs text-ink-500">
          Monitoring level: <span className="text-ink-300">{privacyQuery.data.monitoringLevel}</span>. Self-view{' '}
          <span className="text-ink-300">{privacyQuery.data.selfViewEnabled ? 'enabled' : 'disabled'}</span>. Screenshots{' '}
          <span className="text-ink-300">{privacyQuery.data.screenshotEnabled ? 'enabled' : 'not used'}</span>.{' '}
          {isSelf
            ? 'You are viewing your own activity. Choose a person above to see theirs.'
            : `You’re viewing ${selectedMember?.name ?? 'a team member'}’s activity. Only the super admin can see this page.`}
        </p>
      )}

      {(summaryQuery.isLoading || productivityQuery.isLoading) && <p className="text-sm text-ink-500">Loading activity…</p>}
      {summaryQuery.isError && <p className="field-error">{apiErrorMessage(summaryQuery.error)}</p>}
      {productivityQuery.isError && <p className="field-error">{apiErrorMessage(productivityQuery.error)}</p>}

      {summary && <ActivitySummarySection summary={summary} score={score} scoreValue={scoreValue} isCompanyAdmin={isCompanyAdmin} />}

      {(selectedUserId ?? currentUserId) && (
        <ScreenshotsPanel
          userId={selectedUserId ?? currentUserId!}
          from={from}
          to={to}
          screenshotsEnabled={privacyQuery.data?.screenshotEnabled}
        />
      )}


      {unattributed.length > 0 && <UnattributedActivityPanel activity={activity} />}
    </>
  );
}
