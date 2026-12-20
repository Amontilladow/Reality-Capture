import { WorkforceAgentApiController } from './workforce-agent-api.controller';
import type { WorkforceAgentService } from './workforce-agent.service';
import type { ActivitiesService } from '../activities/activities.service';
import type { ScreenshotsService } from '../screenshots/screenshots.service';
import { IS_PUBLIC_KEY } from '../../../common/decorators/public.decorator';
import { WorkforceAgentAuthGuard } from './workforce-agent-auth.guard';

const agent = { deviceId: 'dev-1', companyId: 'co-1', userId: 'u-1' };

function make() {
  const agents = { touch: jest.fn().mockResolvedValue(undefined), heartbeat: jest.fn(), enroll: jest.fn() };
  const activities = { ingest: jest.fn().mockResolvedValue({ inserted: 1, duplicates: 0 }) };
  const screenshots = {
    getUploadUrl: jest.fn().mockResolvedValue({ uploadUrl: 'https://r2/put', storageKey: 'co-1/workforce-screenshots/u-1/x.jpg' }),
    record: jest.fn().mockResolvedValue({ id: 's-1', capturedAt: '2026-12-20T10:00:00Z', storageKey: 'secret-key' }),
  };
  const ctrl = new WorkforceAgentApiController(
    agents as unknown as WorkforceAgentService, activities as unknown as ActivitiesService, screenshots as unknown as ScreenshotsService);
  return { ctrl, agents, activities, screenshots };
}

describe('WorkforceAgentApiController', () => {
  it('writes activity as the enrolled employee and device from the token, ignoring any device id in the body', async () => {
    const { ctrl, activities, agents } = make();
    const item = { applicationNameRaw: 'acad.exe', activityType: 'ACTIVE' as const, startedAt: '2026-12-20T08:00:00Z', endedAt: '2026-12-20T08:05:00Z', deviceId: 'someone-elses' };
    await ctrl.activitiesIngest(agent, { activities: [item] });
    expect(activities.ingest).toHaveBeenCalledWith('co-1', 'u-1', { activities: [{ ...item, deviceId: 'dev-1' }] });
    expect(agents.touch).toHaveBeenCalledWith('co-1', 'dev-1');
  });

  it('uploads and records screenshots for the token employee only, and returns nothing that can be read back', async () => {
    const { ctrl, screenshots } = make();
    expect((await ctrl.screenshotUploadUrl(agent)).data.uploadUrl).toBe('https://r2/put');
    expect(screenshots.getUploadUrl).toHaveBeenCalledWith('co-1', 'u-1');
    const out = await ctrl.screenshotRecord(agent, { storageKey: 'co-1/workforce-screenshots/u-1/x.jpg', capturedAt: '2026-12-20T10:00:00Z' });
    expect(screenshots.record).toHaveBeenCalledWith('co-1', 'u-1', { storageKey: 'co-1/workforce-screenshots/u-1/x.jpg', capturedAt: '2026-12-20T10:00:00Z', deviceId: 'dev-1' });
    expect(out.data).toEqual({ id: 's-1', capturedAt: '2026-12-20T10:00:00Z' });
  });

  it('is public to the user-session guards, and every route but enroll is behind the device token guard', () => {
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, WorkforceAgentApiController)).toBe(true);
    const proto = WorkforceAgentApiController.prototype as unknown as Record<string, unknown>;
    for (const name of ['heartbeat', 'activitiesIngest', 'screenshotUploadUrl', 'screenshotRecord']) {
      const guards = Reflect.getMetadata('__guards__', proto[name] as object) as unknown[];
      expect(guards).toContain(WorkforceAgentAuthGuard);
    }
    expect(Reflect.getMetadata('__guards__', proto.enroll as object)).toBeUndefined();
  });
});
