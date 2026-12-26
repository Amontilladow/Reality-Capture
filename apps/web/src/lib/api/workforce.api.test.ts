import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./client', () => ({ apiGet: vi.fn(), apiPost: vi.fn(), apiPatch: vi.fn(), apiDelete: vi.fn() }));

import { apiDelete, apiGet, apiPatch, apiPost } from './client';
import * as wf from './workforce.api';

const get = vi.mocked(apiGet);
const post = vi.mocked(apiPost);
const patch = vi.mocked(apiPatch);
const del = vi.mocked(apiDelete);

beforeEach(() => {
  vi.clearAllMocks();
  get.mockResolvedValue('get-result');
  post.mockResolvedValue('post-result');
  patch.mockResolvedValue('patch-result');
  del.mockResolvedValue('del-result');
});

describe('workforce.api: own data versus another user', () => {
  const range = { from: '2026-12-01', to: '2026-12-07' };

  it.each([
    ['getMyActivitySummary', (u?: string) => wf.getMyActivitySummary(range, u), '/workforce/activities/me', '/workforce/activities/u7'],
    ['getMyProductivityScore', (u?: string) => wf.getMyProductivityScore(range, u), '/workforce/productivity/me', '/workforce/productivity/u7'],
    ['getMyShifts', (u?: string) => wf.getMyShifts(range, u), '/workforce/scheduling/shifts/me', '/workforce/scheduling/shifts/u7'],
  ])('%s reads /me by default and the target user when given', async (_n, call, mine, theirs) => {
    await expect(call()).resolves.toBe('get-result');
    expect(get).toHaveBeenLastCalledWith(mine, { params: range });
    await call('u7');
    expect(get).toHaveBeenLastCalledWith(theirs, { params: range });
  });

  it('reads absences for me or for a target user, with no params', async () => {
    await wf.getMyAbsences();
    expect(get).toHaveBeenLastCalledWith('/workforce/scheduling/absences/me');
    await wf.getMyAbsences('u7');
    expect(get).toHaveBeenLastCalledWith('/workforce/scheduling/absences/u7');
  });

  it('only sends includeDecided when asked for decided absences', async () => {
    await wf.listCompanyAbsences();
    expect(get).toHaveBeenLastCalledWith('/workforce/scheduling/absences', { params: { includeDecided: undefined } });
    await wf.listCompanyAbsences(true);
    expect(get).toHaveBeenLastCalledWith('/workforce/scheduling/absences', { params: { includeDecided: 'true' } });
  });
});

describe('workforce.api endpoints', () => {
  it.each([
    ['getWorkforcePrivacySettings', () => wf.getWorkforcePrivacySettings(), '/workforce/privacy-settings'],
    ['getMyTeam', () => wf.getMyTeam(), '/workforce/team'],
    ['listReportingLines', () => wf.listReportingLines(), '/workforce/reporting-lines'],
    ['listApplications', () => wf.listApplications(), '/workforce/applications'],
    ['getMyShiftPreferences', () => wf.getMyShiftPreferences(), '/workforce/scheduling/shift-preferences/me'],
    ['listCompanyShiftPreferences', () => wf.listCompanyShiftPreferences(), '/workforce/scheduling/shift-preferences'],
    ['getGoogleCalendarStatus', () => wf.getGoogleCalendarStatus(), '/workforce/calendar-integration/google-calendar/status'],
    ['listWorkforceDevices', () => wf.listWorkforceDevices(), '/workforce/devices'],
  ])('%s GETs %s', async (_n, call, url) => {
    await expect(call()).resolves.toBe('get-result');
    expect(get).toHaveBeenCalledWith(url);
  });

  it("sends the browser's time zone with today's calendar events", async () => {
    await expect(wf.getTodayCalendarEvents()).resolves.toBe('get-result');
    expect(get).toHaveBeenLastCalledWith('/workforce/calendar-integration/google-calendar/events/today', {
      params: { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
    });
  });

  it('passes date ranges as params for screenshots and company reports', async () => {
    await wf.getMyScreenshots('u1', { from: 'a', to: 'b' });
    expect(get).toHaveBeenLastCalledWith('/workforce/screenshots/u1', { params: { from: 'a', to: 'b' } });
    await wf.getCompanyReport({ from: 'a' });
    expect(get).toHaveBeenLastCalledWith('/workforce/reports/company-summary', { params: { from: 'a' } });
    await wf.getCompanyShifts();
    expect(get).toHaveBeenLastCalledWith('/workforce/scheduling/shifts', { params: undefined });
  });

  it('posts the right bodies', async () => {
    await wf.attributeActivity('a1', 'p1');
    expect(post).toHaveBeenLastCalledWith('/workforce/activities/a1/attribute', { projectId: 'p1' });
    await wf.setReportingLine('u1', 'm1');
    expect(post).toHaveBeenLastCalledWith('/workforce/reporting-lines', { userId: 'u1', managerId: 'm1' });
    const pref = { dayOfWeek: 1, preferred: true, startTime: '08:00', endTime: '16:00' };
    await wf.setMyShiftPreference(pref);
    expect(post).toHaveBeenLastCalledWith('/workforce/scheduling/shift-preferences', pref);
    const shift = { userId: 'u1', shiftDate: '2026-12-22', startTime: '08:00', endTime: '16:00' };
    await wf.assignShift(shift);
    expect(post).toHaveBeenLastCalledWith('/workforce/scheduling/shifts', shift);
    const absence = { absenceType: 'annual_leave' as never, startDate: '2026-12-24', endDate: '2026-12-26', reason: 'Holiday' };
    await wf.requestAbsence(absence);
    expect(post).toHaveBeenLastCalledWith('/workforce/scheduling/absences', absence);
    await expect(wf.createWorkforceEnrollmentCode('u1')).resolves.toBe('post-result');
    expect(post).toHaveBeenLastCalledWith('/workforce/devices/enrollment-codes', { userId: 'u1' });
  });

  it('patches settings, classifications and absence decisions', async () => {
    await wf.updateWorkforcePrivacySettings({ screenshotsEnabled: true } as never);
    expect(patch).toHaveBeenLastCalledWith('/workforce/privacy-settings', { screenshotsEnabled: true });
    await wf.updateApplicationClassification('app1', 'productive' as never);
    expect(patch).toHaveBeenLastCalledWith('/workforce/applications/app1', { productivityClassification: 'productive' });
    await wf.decideAbsence('abs1', 'denied');
    expect(patch).toHaveBeenLastCalledWith('/workforce/scheduling/absences/abs1/decide', { status: 'denied' });
  });

  it('deletes calendar connections and devices', async () => {
    await wf.disconnectGoogleCalendar();
    expect(del).toHaveBeenLastCalledWith('/workforce/calendar-integration/google-calendar');
    await wf.revokeWorkforceDevice('d1');
    expect(del).toHaveBeenLastCalledWith('/workforce/devices/d1');
  });

  it('unwraps the Google Calendar authorize URL', async () => {
    get.mockResolvedValueOnce({ url: 'https://accounts.example/auth' });
    await expect(wf.getGoogleCalendarAuthorizeUrl()).resolves.toBe('https://accounts.example/auth');
    expect(get).toHaveBeenCalledWith('/workforce/calendar-integration/google-calendar/authorize-url');
  });
});
