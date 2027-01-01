import { useState, useCallback } from 'react';
import { AnimatedButton } from '../../components/ui/AnimatedIcon';
import aDownload from 'react-useanimations/lib/download';
import aPlus from 'react-useanimations/lib/plusCircle';
import { useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '../../components/layout/PageHeader';
import { Pagination } from '../../components/ui/Pagination';
import { IssueFormModal } from '../../components/issues/IssueFormModal';
import { IssueDetail } from '../../components/issues/IssueDetail';
import { PageTabs, issueTabs } from '../../components/layout/PageTabs';
import { getIssueDashboard, listReminders, type IssueDetailItem } from '../../lib/api/issues.api';
import { useAuthStore } from '../../store/auth.store';
import { isIssueManager } from '../../lib/constants/issue-constants';
import { apiErrorMessage } from '../../lib/api/client';
import { downloadIssuesListXls } from '../../lib/issues-list-xls';
import { DESKTOP_QUERY, useMediaQuery } from '../../lib/hooks/use-media-query';
import { issueKeys } from '../../lib/issue-queries';
import { useIssueFilters } from './useIssueFilters';
import { useIssueList } from './useIssueList';
import { useIssueBulkActions } from './useIssueBulkActions';
import { IssueViewChips } from './IssueViewChips';
import { IssueFilterBar } from './IssueFilterBar';
import { IssueBulkBar } from './IssueBulkBar';
import { IssueListView } from './IssueListView';
import { IssueDashboard } from './IssueDashboard';
import { RemindersPanel } from './IssueRemindersPanel';
import { useProjectAccess } from '../../lib/hooks/use-project-access';

// Re-exported so existing imports from this module keep working.
export { IssueDashboard } from './IssueDashboard';

type Tab = 'issues' | 'dashboard' | 'reminders';

export default function IssuesPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const currentUser = useAuthStore((s) => s.user);
  const can = useProjectAccess(projectId);
  const isManager = isIssueManager(currentUser?.companyRole);

  const [tab, setTab] = useState<Tab>('issues');
  const filters = useIssueFilters();
  const { selectedIds, setSelectedIds } = filters;
  const desktop = useMediaQuery(DESKTOP_QUERY);
  const [createOpen, setCreateOpen] = useState(searchParams.get('new') === '1');
  const [editIssue, setEditIssue] = useState<IssueDetailItem | null>(null);
  // The open issue lives in the address (?issueId=…), so an issue has a link
  // of its own and the browser's Back button returns to the list (user test
  // 19 Dec 2026: the URL never changed and Back left the Issues page).
  const viewIssueId = searchParams.get('issueId');
  const setViewIssueId = useCallback((id: string | null) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (id) next.set('issueId', id); else next.delete('issueId');
      return next;
    }, { replace: !id });
  }, [setSearchParams]);

  const {
    membersQuery, hierarchyQuery, summaryQuery, issuesQuery, page, setPage,
    hierarchy, issuesWithLocation, levelOptionsForFilter, sections, showSectionHeaders,
  } = useIssueList(projectId, filters);

  // Manager dashboard figures are counted by the API over every issue in the
  // project (one page of the list only ever held the latest 100).
  const dashboardQuery = useQuery({
    queryKey: issueKeys.dashboard(projectId),
    queryFn: () => getIssueDashboard(projectId!),
    enabled: Boolean(projectId) && isManager && tab === 'dashboard',
  });

  const remindersQuery = useQuery({
    queryKey: issueKeys.reminders(projectId),
    queryFn: () => listReminders(projectId!, { perPage: 50 }),
    enabled: Boolean(projectId) && tab === 'reminders',
  });

  const bulk = useIssueBulkActions(projectId, selectedIds, setSelectedIds);

  function handleExport() {
    downloadIssuesListXls(issuesWithLocation).catch((err) => bulk.setBulkDownloadError(apiErrorMessage(err)));
  }

  if (!projectId) return null;

  if (viewIssueId) {
    return (
      <>
        {/* No separate page header: the issue's own title is the heading. */}
        <IssueDetail
          projectId={projectId}
          issueId={viewIssueId}
          onBack={() => setViewIssueId(null)}
          onEdit={(issue) => setEditIssue(issue)}
        />
        {editIssue && (
          <IssueFormModal
            open={Boolean(editIssue)}
            onClose={() => setEditIssue(null)}
            projectId={projectId}
            members={membersQuery.data ?? []}
            hierarchy={hierarchyQuery.data ?? []}
            issue={editIssue}
          />
        )}
      </>
    );
  }

  const s = summaryQuery.data;
  const rows = issuesQuery.data?.data ?? [];
  const members = membersQuery.data ?? [];

  return (
    <>
      <PageHeader
        tabs={<PageTabs label="Issues" tabs={issueTabs(projectId ?? '')} />}
        eyebrow="Project"
        title="Issues"
        subtitle={s ? `${s.total} issues · ${Number(s.active ?? s.open)} open · ${s.overdue} overdue` : undefined}
        actions={
          <>
            <AnimatedButton animation={aDownload} onClick={handleExport} disabled={issuesWithLocation.length === 0} className="btn-secondary">
              Export to Excel
            </AnimatedButton>
            {can.issuesCreate && (
              <AnimatedButton animation={aPlus} onClick={() => setCreateOpen(true)} className="btn-primary">
                New issue
              </AnimatedButton>
            )}
          </>
        }
      />

      <div className="px-6 pt-4 chip-row items-center border-b border-base-600">
        <TabButton active={tab === 'issues'} onClick={() => setTab('issues')}>Issues</TabButton>
        {isManager && <TabButton active={tab === 'dashboard'} onClick={() => setTab('dashboard')}>Dashboard</TabButton>}
        <TabButton active={tab === 'reminders'} onClick={() => setTab('reminders')}>Reminders</TabButton>
      </div>

      {tab === 'issues' && (
        <div className="p-4 sm:p-6 space-y-4">
          <IssueViewChips s={s} activeView={filters.activeView} selectView={filters.selectView} />

          <IssueFilterBar
            filters={filters}
            desktop={desktop}
            hierarchy={hierarchy}
            levelOptionsForFilter={levelOptionsForFilter}
            members={members}
          />

          <IssueBulkBar selectedIds={selectedIds} setSelectedIds={setSelectedIds} bulk={bulk} />

          {issuesQuery.isLoading && <p className="text-sm text-ink-500">Loading issues…</p>}
          {issuesQuery.isSuccess && rows.length === 0 && (
            <div className="panel p-10 text-center text-sm text-ink-500">No issues match this view.</div>
          )}

          {/* The list: one table-like panel on desktop, grouped by
              building and level (levels in levelOrder), "No location" last;
              phones get the compact two-line register. */}
          {issuesWithLocation.length > 0 && (
            <IssueListView
              projectId={projectId}
              desktop={desktop}
              issuesWithLocation={issuesWithLocation}
              sections={sections}
              showSectionHeaders={showSectionHeaders}
              filters={filters}
              setViewIssueId={setViewIssueId}
            />
          )}
          {issuesQuery.data?.meta && (
            <div className="mt-4">
              <Pagination page={page} pageSize={issuesQuery.data.meta.perPage} total={issuesQuery.data.meta.total} onPageChange={setPage} />
            </div>
          )}
        </div>
      )}

      {tab === 'dashboard' && isManager && (
        <IssueDashboard projectId={projectId!} summary={s} dashboard={dashboardQuery.data} isLoading={dashboardQuery.isLoading} />
      )}

      {tab === 'reminders' && (
        <RemindersPanel
          projectId={projectId}
          isManager={isManager}
          members={membersQuery.data ?? []}
          reminders={remindersQuery.data?.data ?? []}
          isLoading={remindersQuery.isLoading}
        />
      )}

      <IssueFormModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        projectId={projectId}
        members={membersQuery.data ?? []}
        hierarchy={hierarchyQuery.data ?? []}
      />
    </>
  );
}

function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`px-4 py-2 text-sm border-b-2 transition-colors -mb-px ${
        active ? 'border-blueprint text-blueprint font-medium' : 'border-transparent text-ink-500 hover:text-ink-100'
      }`}
    >
      {children}
    </button>
  );
}
