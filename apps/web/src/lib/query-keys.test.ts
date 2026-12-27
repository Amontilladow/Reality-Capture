import { describe, expect, it } from 'vitest';
import {
  auditKeys, bimKeys, captureLocationKeys, chatKeys, commandCenterKeys, documentKeys, drawingKeys, emailKeys, mailKeys,
  meetingKeys, meKeys, messageKeys, pinKeys, projectKeys, qaInspectionKeys, qaqcKeys, realityKeys, reportKeys, rfiKeys,
  riskKeys, snagKeys, submittalKeys, toolKeys, transmittalKeys, userKeys, viewerKeys, workforceKeys,
} from './query-keys';

// These keys were typed out inline on each screen before they moved here. The cache entries
// they name must stay exactly the same, so each factory is pinned to the array it replaced.
describe('query key factories keep the keys the screens used', () => {
  it('record lists and summaries', () => {
    expect(snagKeys.all('p')).toEqual(['snag-items', 'p']);
    expect(snagKeys.list('p', 'open', 2)).toEqual(['snag-items', 'p', 'open', 2]);
    expect(snagKeys.summary('p')).toEqual(['snag-summary', 'p']);
    expect(snagKeys.detail('p', 's')).toEqual(['snag', 'p', 's']);
    expect(submittalKeys.list('p', 'all', 1)).toEqual(['submittals', 'p', 'all', 1]);
    expect(submittalKeys.summary('p')).toEqual(['submittal-summary', 'p']);
    expect(transmittalKeys.all('p')).toEqual(['transmittals', 'p']);
    expect(transmittalKeys.summary('p')).toEqual(['transmittal-summary', 'p']);
    expect(qaInspectionKeys.list('p', 'passed', 1)).toEqual(['qa-inspections', 'p', 'passed', 1]);
    expect(qaInspectionKeys.summary('p')).toEqual(['qa-summary', 'p']);
    expect(qaqcKeys.list('p', 'ncr')).toEqual(['qaqc-records', 'p', 'ncr']);
    expect(qaqcKeys.summary('p')).toEqual(['qaqc-summary', 'p']);
    expect(rfiKeys.summary('p')).toEqual(['rfi-summary', 'p']);
    expect(rfiKeys.summary('p', 'main')).toEqual(['rfi-summary', 'p', 'main']);
    expect(documentKeys.all('p')).toEqual(['documents', 'p']);
    expect(documentKeys.list('p', 'report_attachment')).toEqual(['documents', 'p', 'report_attachment']);
  });

  it('reports, risk and project keys', () => {
    expect(riskKeys.summary('p')).toEqual(['risk-summary', 'p']);
    expect(riskKeys.top('p')).toEqual(['risk-top', 'p']);
    expect(riskKeys.trend('p', 30)).toEqual(['risk-trend', 'p', 30]);
    expect(reportKeys.kpis('p')).toEqual(['report-kpis', 'p']);
    expect(meetingKeys.list('p')).toEqual(['meetings', 'p']);
    expect(auditKeys.rfiDetail('p')).toEqual(['audit-project', 'p', 'rfi-detail']);
    expect(projectKeys.permissionGrants('p')).toEqual(['permissionGrants', 'p']);
    expect(projectKeys.contractors('p')).toEqual(['project-contractors', 'p']);
    expect(projectKeys.contractors('p', 'mail-intake')).toEqual(['project-contractors', 'p', 'mail-intake']);
    expect(projectKeys.listFor('all')).toEqual(['projects', 'all']);
    expect(commandCenterKeys.all()).toEqual(['command-center']);
    expect(commandCenterKeys.project('p')).toEqual(['command-center', 'p']);
  });

  it('captures, drawings, viewer and BIM', () => {
    expect(drawingKeys.detail('p', 'd')).toEqual(['drawing', 'p', 'd']);
    expect(pinKeys.all('p')).toEqual(['pins', 'p']);
    expect(pinKeys.forDrawing('p', 'd')).toEqual(['pins', 'p', 'd']);
    expect(viewerKeys.all('p')).toEqual(['viewer', 'p']);
    expect(viewerKeys.location('p', 'l')).toEqual(['viewer', 'p', 'l']);
    expect(viewerKeys.capture('p', 'c')).toEqual(['capture', 'p', 'c']);
    expect(captureLocationKeys.buildLens('p')).toEqual(['buildlens', 'locations', 'p']);
    expect(captureLocationKeys.cameras('p')).toEqual(['camera-locations', 'p']);
    expect(bimKeys.viewerData('p', 'm')).toEqual(['bim-viewer-data', 'p', 'm']);
    expect(bimKeys.elementsByGuid()).toEqual(['bim-element-by-guid']);
    expect(bimKeys.elementByGuid('p', 'm', 'g')).toEqual(['bim-element-by-guid', 'p', 'm', 'g']);
    expect(bimKeys.statusMaps()).toEqual(['bim-element-status-map']);
    expect(bimKeys.statusMap('p', 'm')).toEqual(['bim-element-status-map', 'p', 'm']);
    expect(bimKeys.levelProgress('p')).toEqual(['bim-level-progress', 'p']);
    expect(realityKeys.alignments('p')).toEqual(['reality-alignment', 'p']);
    expect(realityKeys.alignment('p', 'm')).toEqual(['reality-alignment', 'p', 'm']);
  });

  it('mail, messages and tools', () => {
    expect(mailKeys.status()).toEqual(['mail-status']);
    expect(mailKeys.accounts()).toEqual(['mail-accounts']);
    expect(emailKeys.integrationStatus('outlook')).toEqual(['email-integration', 'outlook', 'status']);
    expect(emailKeys.messages('p')).toEqual(['email-messages', 'p']);
    expect(emailKeys.messages('p', 'rfi', 'r')).toEqual(['email-messages', 'p', 'rfi', 'r']);
    expect(messageKeys.unreadCount()).toEqual(['messages-unread-count']);
    expect(messageKeys.inboxPreview()).toEqual(['messages-inbox-preview']);
    expect(chatKeys.unreadCount()).toEqual(['chat-unread-count']);
    expect(toolKeys.convertFormats()).toEqual(['tools', 'convert', 'formats']);
    expect(toolKeys.convertTargets('dwg')).toEqual(['tools', 'convert', 'targets', 'dwg']);
    expect(toolKeys.pdfStatus()).toEqual(['tools', 'pdf', 'status']);
    expect(userKeys.all()).toEqual(['users', 'all']);
  });

  it('the caller\'s workspace and workforce', () => {
    expect(meKeys.all()).toEqual(['me']);
    expect(meKeys.tasks()).toEqual(['me', 'tasks']);
    expect(meKeys.taskUpdates('t')).toEqual(['me', 'tasks', 't', 'updates']);
    expect(meKeys.projectTasks(null)).toEqual(['me', 'project-tasks', null]);
    expect(meKeys.agenda()).toEqual(['me', 'agenda']);
    expect(meKeys.agenda('a', 'b', null)).toEqual(['me', 'agenda', 'a', 'b', null]);
    expect(meKeys.priorities('p')).toEqual(['me', 'priorities', 'p']);
    expect(meKeys.todayDeferrals()).toEqual(['me', 'today-deferrals']);
    expect(meKeys.todayDeferrals('2026-12-27')).toEqual(['me', 'today-deferrals', '2026-12-27']);
    expect(meKeys.workspace(null)).toEqual(['me', 'workspace', null]);
    expect(meKeys.saved()).toEqual(['me', 'saved']);
    expect(meKeys.calendarConnections()).toEqual(['me', 'calendar-connections']);
    expect(meKeys.search('pump')).toEqual(['me', 'search', 'pump']);
    expect(workforceKeys.team()).toEqual(['workforce', 'team']);
    expect(workforceKeys.activities('me')).toEqual(['workforce', 'activities', 'me']);
    expect(workforceKeys.activities('u', 'f', 't')).toEqual(['workforce', 'activities', 'u', 'f', 't']);
    expect(workforceKeys.productivity('u', 'f', 't')).toEqual(['workforce', 'productivity', 'u', 'f', 't']);
    expect(workforceKeys.screenshots('u', 'f', 't')).toEqual(['workforce', 'screenshots', 'u', 'f', 't']);
    expect(workforceKeys.privacySettings()).toEqual(['workforce', 'privacy-settings']);
    expect(workforceKeys.devices()).toEqual(['workforce', 'devices']);
    expect(workforceKeys.applications()).toEqual(['workforce', 'applications']);
    expect(workforceKeys.reportingLines()).toEqual(['workforce', 'reporting-lines']);
    expect(workforceKeys.absences('company')).toEqual(['workforce', 'absences', 'company']);
    expect(workforceKeys.shifts('me')).toEqual(['workforce', 'shifts', 'me']);
    expect(workforceKeys.shiftPreferences('me')).toEqual(['workforce', 'shift-preferences', 'me']);
    expect(workforceKeys.companySummary('f', 't')).toEqual(['workforce', 'reports', 'company-summary', 'f', 't']);
    expect(workforceKeys.calendarIntegration()).toEqual(['workforce', 'calendar-integration']);
    expect(workforceKeys.calendarStatus()).toEqual(['workforce', 'calendar-integration', 'status']);
    expect(workforceKeys.calendarEventsToday()).toEqual(['workforce', 'calendar-integration', 'events', 'today']);
  });
});
