/* eslint-disable @typescript-eslint/no-explicit-any */
// PREVIEW ONLY sample data. Every name, number and date is fictional.
import { CONVERT_FORMATS, CONVERT_TARGETS } from './converter-fixtures';
type Fix = [method: string, re: RegExp, fn: (m: RegExpExecArray, params: any) => { data: any; meta?: any }];
const d = (data: any, meta?: any) => ({ data, meta });
const page = (items: any[]) => d(items, { total: items.length, page: 1, perPage: 25, totalPages: 1 });
const now = '2026-12-18T09:30:00.000Z';
const day = (n: number) => new Date(Date.UTC(2026, 11, 18 - n, 8, 15)).toISOString();

const P1 = 'p-saadiyat';
const projects = [
  { id: P1, companyId: 'c-1', name: 'Saadiyat Grove Residences', code: 'SGR', city: 'Abu Dhabi', country: 'UAE', status: 'active', phase: 'construction', settings: {}, createdBy: 'u-1', createdAt: day(120), updatedAt: day(0), captureCount: 1284, openIssueCount: 87, memberCount: 46 },
  { id: 'p-yas', companyId: 'c-1', name: 'Yas Bay Mixed-Use Tower', code: 'YBT', city: 'Abu Dhabi', country: 'UAE', status: 'active', phase: 'construction', settings: {}, createdBy: 'u-1', createdAt: day(300), updatedAt: day(1), captureCount: 2210, openIssueCount: 41, memberCount: 63 },
  { id: 'p-marina', companyId: 'c-1', name: 'Dubai Marina Podium Works', code: 'DMP', city: 'Dubai', country: 'UAE', status: 'active', phase: 'mep_installation', settings: {}, createdBy: 'u-1', createdAt: day(200), updatedAt: day(2), captureCount: 642, openIssueCount: 19, memberCount: 28 },
  { id: 'p-villas', companyId: 'c-1', name: 'Al Reem Villas on Piles', code: 'ARV', city: 'Abu Dhabi', country: 'UAE', status: 'planning', phase: 'design', settings: {}, createdBy: 'u-1', createdAt: day(20), updatedAt: day(3), captureCount: 54, openIssueCount: 3, memberCount: 12 },
];

const rev = (id: string, n: string, status: string, days: number) => ({
  id: `r-${id}`, companyId: 'c-1', projectId: P1, drawingId: id, revisionNumber: n, workflowStatus: status,
  issueDate: day(days + 3), lastVerifiedAt: day(days), isSuperseded: false, offlineEligibility: true,
  synchronizationStatus: 'SYNCED', documentClassification: 'CONSTRUCTION', sourceProvider: 'internal', createdAt: day(days), updatedAt: day(days),
});
const dwg = (i: number, num: string, title: string, disc: string, zone: string, level: string, revN: string, status: string, days: number, sub = 'M4 MEP') => ({
  id: `d-${i}`, companyId: 'c-1', projectId: P1, drawingNumber: num, drawingTitle: title, discipline: disc,
  buildingOrZone: zone, floorOrLevel: level, originator: 'Atkins', responsibleSubcontractor: sub, sourceProvider: 'internal',
  sourceFileId: `f-${i}`, currentWorkflowStatus: status, currentIsSuperseded: false, createdAt: day(days + 10), updatedAt: day(days),
  currentRevision: rev(`d-${i}`, revN, status, days),
});
const drawings = [
  dwg(1, 'SGR-ATK-ARC-DWG-B01-GF-0001', 'Ground floor general arrangement plan', 'Architecture', 'Building B01', 'Ground floor', 'C03', 'APPROVED', 0),
  dwg(2, 'SGR-ATK-STR-DWG-B01-L01-TB-MJ-0104-SHT02', 'First floor slab reinforcement details at the transfer beam and podium movement joint, sheet 2 of 3', 'Structural', 'Building B01', 'Level 01', 'B02', 'UNDER_REVIEW', 1, 'Al Habtoor Steel'),
  dwg(3, 'SGR-ATK-MEP-DWG-B01-L02-0210', 'Level 02 chilled water and drainage layout', 'MEP', 'Building B01', 'Level 02', 'A01', 'APPROVED_WITH_COMMENTS', 1),
  dwg(4, 'SGR-ATK-ARC-DWG-B02-RF-0301', 'Roof plan and waterproofing details', 'Architecture', 'Building B02', 'Roof', 'D01', 'REVISE_RESUBMIT', 2),
  dwg(5, 'SGR-ATK-STR-DWG-B02-FD-0012', 'Pile cap and ground beam layout', 'Structural', 'Building B02', 'Foundation', 'C01', 'APPROVED', 3, 'Al Habtoor Steel'),
  dwg(6, 'SGR-ATK-ELE-DWG-B01-L03-0320', 'Level 03 lighting and small power layout', 'Electrical', 'Building B01', 'Level 03', 'B01', 'UNDER_REVIEW', 4),
  dwg(7, 'SGR-ATK-ARC-DWG-SITE-0002', 'Site arrangement and hard landscape plan', 'Architecture', 'Site', 'External', 'B04', 'APPROVED', 5, 'Green Oasis Landscaping'),
  dwg(8, 'SGR-ATK-FLS-DWG-B02-L01-0140', 'Level 01 fire alarm and sprinkler layout', 'Fire & life safety', 'Building B02', 'Level 01', 'A02', 'REJECTED', 6),
];

const issue = (i: number, title: string, status: string, priority: string, cat: string, assignee: string, days: number) => ({
  id: `i-${i}`, projectId: P1, companyId: 'c-1', number: i, code: `SGR-ISS-${String(140 + i).padStart(4, '0')}`, issueNumber: `SGR-ISS-${String(140 + i).padStart(4, '0')}`,
  title, description: '', status, priority, category: cat, assignedToName: assignee, assignedTo: 'u-2', createdBy: 'u-3', createdByName: 'Rahul K.',
  dueDate: day(-days), deadline: day(-days), createdAt: day(days + 2), updatedAt: day(days), locationName: 'Building B01 · Level 02',
});
const issues = [
  issue(1, 'Sleeve missing at gridline C/4 core wall', 'open', 'high', 'structural', 'Ali Hamad', 2),
  issue(2, 'Chilled water pipe clashes with cable tray, corridor L02', 'in_progress', 'critical', 'mep', 'Sara Nasser', 1),
  issue(3, 'Waterproofing lap not to detail at roof upstand', 'under_review', 'medium', 'architectural', 'Yousef Karim', 4),
  issue(4, 'Door frame out of plumb, unit B01-204', 'resolved', 'low', 'architectural', 'Hassan Ali', 6),
  issue(5, 'Fire stopping incomplete at riser shaft L03', 'open', 'high', 'fire_safety', 'Mona Saeed', 0),
];

const rfi = (i: number, subject: string, status: string, disc: string, days: number) => ({
  id: `rfi-${i}`, projectId: P1, rfiNumber: `SGR-RFI-${String(60 + i).padStart(4, '0')}`, number: `SGR-RFI-${String(60 + i).padStart(4, '0')}`, subject, title: subject,
  status, workflowStatus: status, priority: 'medium', discipline: disc, dueDate: day(-days), responseDueDate: day(-days), createdAt: day(days + 5), updatedAt: day(days),
  raisedByName: 'Muhamed A.', assignedToName: 'Atkins', costImpact: false, timeImpact: i === 2,
});
const rfis = [
  rfi(1, 'Confirm waterproofing detail at podium slab joint', 'open', 'Architecture', 3),
  rfi(2, 'Clarify pile cap reinforcement at PC-14', 'under_review', 'Structural', 1),
  rfi(3, 'Chilled water riser route through transfer beam', 'answered', 'MEP', 6),
  rfi(4, 'Facade bracket spacing at level 09', 'open', 'Facade', 2),
];


const hierarchy = [
  { id: 'b-1', projectId: P1, name: 'Building B01', code: 'B01', levels: [
    { id: 'l-1', buildingId: 'b-1', name: 'Ground floor', levelOrder: 0 }, { id: 'l-2', buildingId: 'b-1', name: 'Level 01', levelOrder: 1 }, { id: 'l-3', buildingId: 'b-1', name: 'Level 02', levelOrder: 2 } ] },
  { id: 'b-2', projectId: P1, name: 'Building B02', code: 'B02', levels: [ { id: 'l-4', buildingId: 'b-2', name: 'Roof', levelOrder: 9 } ] },
];
const snag = (i: number, title: string, status: string, priority: string, trade: string, b: string, l: string, who: string, days: number) => ({
  id: `s-${i}`, companyId: 'c-1', projectId: P1, snagNumber: `SGR-SNG-${String(200 + i).padStart(4, '0')}`, title, status, priority, trade,
  buildingId: b, levelId: l, assignedTo: 'u-2', assignedToName: who, createdBy: 'u-3', createdByName: 'Rahul K.', dueDate: day(-days), createdAt: day(days + 4), updatedAt: day(days),
});
const snags = [
  snag(1, 'Paint touch-up at corridor wall, unit B01-101', 'open', 'low', 'Finishes', 'b-1', 'l-1', 'Hassan Ali', 2),
  snag(2, 'Missing skirting at lobby entrance', 'open', 'medium', 'Finishes', 'b-1', 'l-1', 'Yousef Karim', -1),
  snag(3, 'Socket outlet cover cracked, unit B01-204', 'fixed', 'medium', 'Electrical', 'b-1', 'l-3', 'Sara Nasser', 1),
  snag(4, 'Sealant gap at window frame, bedroom 2', 'open', 'high', 'Facade', 'b-1', 'l-2', 'Mona Saeed', 0),
  snag(5, 'Ponding water near roof drain RD-04', 'open', 'high', 'Waterproofing', 'b-2', 'l-4', 'Ali Hamad', 3),
];
const rfiDetail = (r: any) => ({ ...r, companyId: 'c-1', question: 'The waterproofing membrane lap at the podium slab joint is shown as 100 mm on drawing SGR-ATK-ARC-DWG-B02-RF-0301 Rev D01, but the specification calls for 150 mm. Please confirm which lap applies at the movement joint.', answer: undefined, costImpactLevel: 'no', timeImpactLevel: 'low', timeImpactDays: 3, drawingImpactLevel: 'no', createdBy: 'u-1', origin: 'main_contractor' });

export const FIXTURES: Fix[] = [
  ['POST', /^\/auth\/refresh$/, () => d({ tokens: { accessToken: 'preview', expiresIn: 3600 } })],
  ['GET', /^\/tools\/convert\/formats$/, () => d({ available: true, formats: CONVERT_FORMATS })],
  ['GET', /^\/tools\/convert\/targets\/([a-z0-9_]+)$/, (m) => { const byId = (id: string) => CONVERT_FORMATS.find((f: any) => f.id === id) ?? { id, name: id.toUpperCase(), category: 'other', extensions: [id] }; return d({ source: byId(m[1]), targets: (CONVERT_TARGETS[m[1]] ?? []).map(byId) }); }],
  ['POST', /^\/tools\/convert\/upload-url$/, () => d({ uploadUrl: 'https://storage.preview.invalid/put', storageKey: 'c-1/tool-convert/u-1/demo.dwg' })],
  ['GET', /^\/auth\/me$/, () => d({ id: 'u-1', companyId: 'c-1', companyRole: 'super_admin', firstName: 'Omar', lastName: 'Haddad', pendingApproval: false })],
  ['GET', /^\/(notifications|messages|chat)\/unread-count$/, (m) => d({ count: m[1] === 'notifications' ? 4 : 2 })],
  ['GET', /^\/mail\/status$/, () => d({ enabled: true })],
  ['GET', /^\/mail\/accounts$/, () => d([{ id: 'ma-1', email: 'omar.haddad@m4-demo.com', status: 'connected' }, { id: 'ma-2', email: 'site.office.saadiyat@m4-demo.com', status: 'authorization_required' }])],
  ['GET', /^\/ai-connections$/, () => d({ connected: true, provider: 'anthropic', model: 'claude-sonnet', apiKeyLast4: '7Q2x', lastValidatedAt: '2026-12-19T08:12:00Z', lastValidationError: null })],
  ['GET', /^\/email-integration\/outlook\/status$/, () => d({ status: 'connected', connectedEmail: 'omar.haddad@m4-demo.com' })],
  ['GET', /^\/email-integration\/gmail\/status$/, () => d({ status: 'not_connected' })],
  ['GET', /^\/site-drawings\/sharepoint-integration$/, () => d({ connected: true, isActive: true, tenantId: 'm4demo.onmicrosoft.com', lastSuccessfulSyncAt: '2026-12-20T06:00:00Z', lastAttemptedSyncAt: '2026-12-20T06:00:00Z', lastSyncError: null, projectSites: { 'p-saadiyat': { siteId: 'm4demo.sharepoint.com,1a2b,3c4d', driveId: 'b!Xy12-SGR-Drawings' } } })],
  ['GET', /^\/company\/signup-code$/, () => d({ code: 'M4-SGR-7421' })],
  ['GET', /^\/api-keys$/, () => d([{ id: 'k-1', name: 'Procore sync', keyPrefix: 'rc_live_8f2a', projectAccess: 'scoped', projectIds: ['p-saadiyat', 'p-yas'], revokedAt: null }, { id: 'k-2', name: 'Power BI reporting', keyPrefix: 'rc_live_31c9', projectAccess: 'legacy_all', projectIds: [], revokedAt: null }])],
  ['GET', /^\/webhooks$/, () => d([{ id: 'w-1', url: 'https://hooks.m4-demo.com/reality-capture/issues', eventTypes: ['issue.created', 'issue.status_changed'], isActive: true }])],
  ['GET', /^\/platform-owner\/me$/, () => d({ isOwner: false, engineeringToolsPublic: true })],
  ['GET', /^\/subscription$/, () => d({ status: 'active', trialEndsAt: null, plan: { tier: 'enterprise', maxProjects: 50, maxUsers: 500, maxStorageBytes: 2e12 }, usage: { activeProjects: 4, activeUsers: 149, storageBytes: 6.4e11 } })],
  ['GET', /^\/projects$/, () => page(projects)],
  ['GET', /^\/projects\/([^/]+)$/, (m) => d(projects.find((p) => p.id === m[1]) ?? projects[0])],
  ['GET', /^\/projects\/[^/]+\/site-drawings$/, () => page(drawings)],
  ['GET', /^\/projects\/[^/]+\/site-drawings\/dashboard-stats$/, () => d({ total: 1248, currentAuthorized: 932, superseded: 214, underReview: 64, newlyReceived: 23, requiringAttention: 18, recentRevisionActivity: 41, pendingReview: 6 })],
  ['GET', /^\/projects\/[^/]+\/site-drawings\/filter-options$/, () => d({ disciplines: ['Architecture', 'Structural', 'MEP', 'Electrical', 'Fire & life safety'], buildingsOrZones: ['Building B01', 'Building B02', 'Site'], floorsOrLevels: ['Foundation', 'Ground floor', 'Level 01', 'Level 02', 'Level 03', 'Roof'], subcontractors: ['M4 MEP', 'Al Habtoor Steel', 'Green Oasis Landscaping'] })],
  ['GET', /^\/projects\/[^/]+\/site-drawings\/source-health$/, () => d({ provider: 'internal', reachable: true })],
  ['GET', /^\/reports\/company-summary$/, () => d({ projects: [
    { projectId: P1, projectName: 'Saadiyat Grove Residences', projectCode: 'SGR', risk: { criticalCount: 2, overdueCount: 5, totalOpenRisks: 14, overallScore: 13, overallLevel: 'medium' }, issues: { critical: 3, overdue: 9, total: 87 }, snagging: { overdue: 12, total: 164 }, rfis: { overdue: 4, total: 38 }, qaqc: { critical: 1, overdue: 3, total: 52 }, bimFailedCount: 0 },
    { projectId: 'p-yas', projectName: 'Yas Bay Mixed-Use Tower', projectCode: 'YBT', risk: { criticalCount: 0, overdueCount: 2, totalOpenRisks: 9, overallScore: 8, overallLevel: 'low' }, issues: { critical: 1, overdue: 4, total: 41 }, snagging: { overdue: 3, total: 88 }, rfis: { overdue: 1, total: 22 }, qaqc: { critical: 0, overdue: 1, total: 30 }, bimFailedCount: 1 },
    { projectId: 'p-marina', projectName: 'Dubai Marina Podium Works', projectCode: 'DMP', risk: { criticalCount: 1, overdueCount: 1, totalOpenRisks: 6, overallScore: 11, overallLevel: 'medium' }, issues: { critical: 0, overdue: 2, total: 19 }, snagging: { overdue: 0, total: 40 }, rfis: { overdue: 2, total: 15 }, qaqc: { critical: 0, overdue: 0, total: 12 }, bimFailedCount: 0 },
  ] })],
  ['GET', /^\/me\/preferences$/, () => d({ timezone: 'Asia/Dubai', clockFormat: '24h', perspective: 'engineering', stickyNotes: [] })],
  ['GET', /^\/me\/workspace$/, () => d({ timezone: 'Asia/Dubai', today: '2026-12-20', assigned: [], awaitingReview: [], awaitingResponse: [], dueToday: [], overdue: [], ownTasks: [], recentlyAssigned: [] })],
  ['GET', /^\/me\/(priorities|agenda|tasks|calendar-connections|today-deferrals)$/, () => d([])],
  ['GET', /^\/projects\/[^/]+\/issues\/summary$/, () => d({ total: 87, open: 34, active: 52, inProgress: 18, resolved: 21, closed: 14, critical: 3, overdue: 9, createdThisWeek: 11, closedThisWeek: 7 })],
  ['GET', /^\/projects\/[^/]+\/command-center$/, () => d({ timezone: 'Asia/Dubai', today: '2026-12-20', project: { id: P1, name: 'Saadiyat Grove Residences', code: 'SGR', status: 'active', location: 'Abu Dhabi, UAE', lastUpdatedAt: now }, kpis: { totalDrawings: 1248, drawingsUnderReview: 64, pendingActions: 23, overdueItems: 9, documentCompliance: 96, complianceBasis: { approved: 932, known: 970, minimum: 20 } }, attention: { counts: {}, total: 0, items: [] } })],
  ['GET', /^\/projects\/[^/]+\/issues$/, () => page(issues)],
  ['GET', /^\/projects\/[^/]+\/rfis$/, () => page(rfis)],
  ['GET', /^\/projects\/[^/]+\/rfis\/summary$/, () => d({ total: 38, open: 21, answered: 12, overdue: 4 })],
  ['GET', /^\/projects\/[^/]+\/rfis\/[^/]+\/(comments|attachments|external-access|letters|emails)$/, () => d([])],
  ['GET', /^\/projects\/[^/]+\/rfis\/([^/]+)$/, () => d(rfiDetail(rfis[0]))],
  ['GET', /^\/projects\/[^/]+\/snag-items\/summary$/, () => d({ total: 164, open: 41, fixed: 23, verified: 100, overdue: 12 })],
  ['GET', /^\/projects\/[^/]+\/snag-items$/, () => page(snags)],
  ['GET', /^\/projects\/[^/]+\/hierarchy$/, () => d(hierarchy)],
  ['GET', /^\/projects\/[^/]+\/(members|organizations\/members|organizations|permission-grants)$/, () => d([])],
  ['GET', /^\/projects\/[^/]+\/drawings\/?$/, () => d([])],
  ['GET', /^\/projects\/[^/]+\/captures$/, () => page([])],
  ['GET', /^\/audit\/project\/[^/]+$/, () => page([])],
  ['GET', /^\/me\/saved$/, () => d([])],
  ['GET', /^\/projects\/[^/]+\/site-drawings\/offline-packages$/, () => d([])],
  ['GET', /^\/projects\/[^/]+\/site-drawings\/[^/]+\/notify-me$/, () => d({ notifying: true })],
  ['GET', /^\/projects\/[^/]+\/site-drawings\/([^/]+)\/revisions$/, (m) => {
    const dw = drawings.find((x) => x.id === m[1]) ?? drawings[0];
    const cur = { ...dw.currentRevision, fileSizeBytes: 2.4e6, extractionStatus: 'OK' };
    const old = { ...dw.currentRevision, id: `${dw.currentRevision.id}-old`, revisionNumber: 'C02', workflowStatus: 'APPROVED_WITH_COMMENTS', isSuperseded: true, issueDate: day(30), lastVerifiedAt: day(28), createdAt: day(30), fileSizeBytes: 2.1e6, extractionStatus: 'OK' };
    return d([cur, old]);
  }],
  ['GET', /^\/projects\/[^/]+\/site-drawings\/([^/]+)$/, (m) => {
    const dw = drawings.find((x) => x.id === m[1]) ?? drawings[0];
    return d({ ...dw, currentRevisionId: dw.currentRevision.id });
  }],
];
