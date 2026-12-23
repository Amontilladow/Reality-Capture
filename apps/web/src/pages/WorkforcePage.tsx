import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PageHeader } from '../components/layout/PageHeader';
import { useAuthStore } from '../store/auth.store';
import { Tabs, TabPanel, type TabItem } from '../components/ui/Tabs';
import { WorkforceDevicesAdmin } from '../components/workforce/WorkforceDevicesAdmin';
import { useWorkforceActivity } from '../components/workforce/useWorkforceActivity';
import { ActivityTab } from '../components/workforce/ActivityTab';
import { MyScheduling } from '../components/workforce/MyScheduling';
import { CalendarIntegrationPanel } from '../components/workforce/CalendarIntegrationPanel';
import { PrivacySettingsAdmin } from '../components/workforce/PrivacySettingsAdmin';
import { ReportingLinesAdmin } from '../components/workforce/ReportingLinesAdmin';
import { ApplicationsAdmin } from '../components/workforce/ApplicationsAdmin';
import { CompanyReportAdmin } from '../components/workforce/CompanyReportAdmin';
import { ShiftSchedulingAdmin } from '../components/workforce/ShiftSchedulingAdmin';
import { AbsenceRequestsAdmin } from '../components/workforce/AbsenceRequestsAdmin';

type WorkforceTab = 'activity' | 'schedule' | 'devices' | 'admin' | 'admin-apps' | 'admin-shifts';

export default function WorkforcePage() {
  const currentUser = useAuthStore((s) => s.user);
  // Workforce is super admin only (the route, the menu and every API call). The flag keeps the admin tabs
  // honest if the page is ever rendered for anyone else: the API would refuse them anyway.
  const isCompanyAdmin = currentUser?.companyRole === 'super_admin';

  // The Google Calendar OAuth return (?calendar=connected|declined|failed) reports its outcome in the
  // schedule tab's calendar panel, so open there when it is present; otherwise the result is hidden.
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState<WorkforceTab>(() => (searchParams.get('calendar') ? 'schedule' : 'activity'));

  const activity = useWorkforceActivity(isCompanyAdmin);
  const { from, to, isSelf, selectedMember } = activity;

  const tabs: TabItem[] = [
    { key: 'activity', label: 'Activity' },
    { key: 'schedule', label: 'My schedule' },
    // Team admin was one long page; it is three tabs now (user test 19 Dec 2026).
    ...(isCompanyAdmin ? [
      { key: 'devices', label: 'Capture PCs' },
      { key: 'admin', label: 'Monitoring & people' },
      { key: 'admin-apps', label: 'Apps & reports' },
      { key: 'admin-shifts', label: 'Shifts & absences' },
    ] : []),
  ];

  return (
    <>
      <PageHeader eyebrow={isSelf ? 'My Activity' : `${selectedMember?.name ?? 'Team member'}'s Activity`} title="Workforce" />

      <div className="p-4 sm:p-6 space-y-8">
        {/* One page held your activity, your schedule and every admin
            setting stacked together; tabs keep each job on its own. */}
        <Tabs items={tabs} active={tab} onChange={(key) => setTab(key as WorkforceTab)} />

        <TabPanel tabKey="activity" active={tab}><div className="space-y-8">
          <ActivityTab
            activity={activity}
            isCompanyAdmin={isCompanyAdmin}
            currentUserId={currentUser?.id}
            onAddPc={() => setTab('devices')}
          />
        </div></TabPanel>

        <TabPanel tabKey="schedule" active={tab}><div className="space-y-8">
          <MyScheduling />
          <CalendarIntegrationPanel />
        </div></TabPanel>

        {isCompanyAdmin && (
          <>
          <TabPanel tabKey="devices" active={tab}><div className="space-y-8">
            <WorkforceDevicesAdmin />
          </div></TabPanel>
          <TabPanel tabKey="admin" active={tab}><div className="space-y-8">
            <PrivacySettingsAdmin />
            <ReportingLinesAdmin />
          </div></TabPanel>
          <TabPanel tabKey="admin-apps" active={tab}><div className="space-y-8">
            <ApplicationsAdmin />
            <CompanyReportAdmin from={from} to={to} />
          </div></TabPanel>
          <TabPanel tabKey="admin-shifts" active={tab}><div className="space-y-8">
            <ShiftSchedulingAdmin />
            <AbsenceRequestsAdmin />
          </div></TabPanel>
          </>
        )}
      </div>
    </>
  );
}
