import type { AuthenticatedUser } from '@engineeringos/types';
import { TimelineController } from './timeline.controller';
import type { TimelineService } from './timeline.service';

const stub = () => new Proxy({} as Record<string, jest.Mock>, {
  get: (t, k: string) => (t[k] ??= jest.fn(async (...args: unknown[]) => ({ from: k, args }))),
});

describe('TimelineController', () => {
  const u = { id: 'u1', companyId: 'c1' } as AuthenticatedUser;
  let svc: Record<string, jest.Mock>;
  let ctrl: TimelineController;
  beforeEach(() => {
    svc = stub();
    ctrl = new TimelineController(svc as unknown as TimelineService);
  });

  const dto = { phase: 'structure', entryDate: '2026-01-01', title: 'x' };
  const cases: Array<[keyof TimelineController, unknown[], string, unknown[]]> = [
    ['create', [u, 'p1', dto], 'create', ['c1', 'p1', 'u1', dto]],
    ['getProjectTimeline', [u, 'p1', 'structure', 'l1', '2026-01-01', '2026-02-01'], 'getProjectTimeline',
      ['c1', 'p1', { phase: 'structure', locationId: 'l1', dateFrom: '2026-01-01', dateTo: '2026-02-01' }]],
    ['getProjectTimeline', [u, 'p1'], 'getProjectTimeline', ['c1', 'p1', { phase: undefined, locationId: undefined, dateFrom: undefined, dateTo: undefined }]],
    ['getPhaseOverview', [u, 'p1'], 'getPhaseOverview', ['c1', 'p1']],
    ['getLocationHistory', [u, 'p1', 'l1'], 'getLocationHistory', ['c1', 'p1', 'l1']],
    ['compare', [u, 'p1', 'capA', 'capB'], 'getComparison', ['c1', 'p1', 'capA', 'capB']],
  ];

  it.each(cases)('%s passes the caller\'s company and the route inputs to the service and wraps it in ok()', async (method, args, svcMethod, expected) => {
    const res = await (ctrl[method] as (...a: unknown[]) => Promise<unknown>)(...args);
    expect(svc[svcMethod]).toHaveBeenCalledWith(...expected);
    expect(res).toEqual({ data: { from: svcMethod, args: expected }, error: null });
  });
});
