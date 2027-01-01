import { Logger, ValidationPipe } from '@nestjs/common';
import { readFileSync } from 'fs';
import { join } from 'path';
import { DemoRequestsController, StatusController, WebsiteAdminController } from './website.controllers';
import { DemoRequestDto } from './dto/demo-request.dto';
import { CreateIncidentDto } from './dto/incident.dto';
import { DemoRequestsService } from './demo-requests.service';
import { expectedSlots, historyDates, liveState, toIncidentViews } from './status.service';
import { stateForImpact, worstState, STATUS_COMPONENTS, SLOTS_PER_DAY } from './status.registry';
import { StatusProbeService } from './status-probe.service';
import { PLATFORM_OWNER_ONLY_KEY } from '../../common/platform-owner/platform-owner.guard';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';

const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
const validateDemo = (body: unknown) => pipe.transform(body, { type: 'body', metatype: DemoRequestDto }) as Promise<DemoRequestDto>;
const validateIncident = (body: unknown) => pipe.transform(body, { type: 'body', metatype: CreateIncidentDto }) as Promise<CreateIncidentDto>;
const goodDemo = { name: 'Sara Ahmed', email: 'Sara@Example.com', company: 'Gulf Builders', elapsedMs: 9000 };

beforeAll(() => { jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined); });

describe('status registry', () => {
  it('maps an incident\'s impact to a component state, and picks the worst state', () => {
    expect(stateForImpact('critical', 'investigating')).toBe('major_outage');
    expect(stateForImpact('major', 'identified')).toBe('partial_outage');
    expect(stateForImpact('minor', 'monitoring')).toBe('degraded');
    expect(stateForImpact('maintenance', 'in_progress')).toBe('maintenance');
    expect(stateForImpact('maintenance', 'scheduled')).toBe('operational');
    expect(worstState(['operational', 'degraded', 'unknown'])).toBe('degraded');
    expect(worstState([])).toBe('unknown');
  });
  it('lists six customer-facing components with no internal host names', () => {
    expect(STATUS_COMPONENTS.map((c) => c.key)).toEqual(['website', 'api', 'database', 'storage', 'jobs', 'ai']);
    for (const c of STATUS_COMPONENTS) expect(`${c.name} ${c.description}`).not.toMatch(/render|redis|qdrant|postgres|s3|engineeringos-/i);
  });
});

describe('status service helpers', () => {
  const now = new Date('2026-12-26T12:00:00Z');
  it('gives 90 UTC days ending today', () => {
    const d = historyDates(now);
    expect(d).toHaveLength(90);
    expect(d[89]).toBe('2026-12-26');
    expect(d[0]).toBe('2026-09-28');
  });
  it('counts the slots the API should have written since monitoring began', () => {
    expect(expectedSlots('2026-12-25', new Date('2026-12-01T00:00:00Z'), now)).toBe(SLOTS_PER_DAY);
    expect(expectedSlots('2026-12-26', new Date('2026-12-01T00:00:00Z'), now)).toBe(144); // 12 hours so far
    expect(expectedSlots('2026-12-26', new Date('2026-12-26T11:00:00Z'), now)).toBe(12);
    expect(expectedSlots('2026-12-20', new Date('2026-12-26T11:00:00Z'), now)).toBe(0); // before monitoring
  });
  it('turns the newest checks into a live state: one failure degraded, two an outage, stale unknown', () => {
    const at = (min: number) => new Date(now.getTime() - min * 60_000);
    expect(liveState('storage', [{ ok: true, checkedAt: at(3) }], now)).toBe('operational');
    expect(liveState('storage', [{ ok: false, checkedAt: at(3) }, { ok: true, checkedAt: at(8) }], now)).toBe('degraded');
    expect(liveState('storage', [{ ok: false, checkedAt: at(3) }, { ok: false, checkedAt: at(8) }], now)).toBe('partial_outage');
    expect(liveState('database', [{ ok: false, checkedAt: at(3) }, { ok: false, checkedAt: at(8) }], now)).toBe('major_outage');
    expect(liveState('jobs', [{ ok: true, checkedAt: at(45) }], now)).toBe('unknown');
    expect(liveState('jobs', [], now)).toBe('unknown');
    expect(liveState('api', [], now)).toBe('operational');
  });
  it('builds incident views with their updates and drops unknown component keys', () => {
    const views = toIncidentViews(
      [{ id: 'i1', title: 'Slow uploads', impact: 'minor', status: 'monitoring', components: ['storage', 'nope'], startedAt: now, resolvedAt: null, updatedAt: now }],
      [{ id: 'u1', incidentId: 'i1', status: 'monitoring', message: 'Fix applied', createdAt: now }, { id: 'u2', incidentId: 'other', status: 'resolved', message: 'x', createdAt: now }],
    );
    expect(views[0].components).toEqual(['storage']);
    expect(views[0].updates.map((u) => u.id)).toEqual(['u1']);
  });
});

describe('DemoRequestsController', () => {
  function make() {
    const create = jest.fn().mockResolvedValue({ id: 'd1' });
    return { ctrl: new DemoRequestsController({ create } as unknown as DemoRequestsService), create };
  }
  it('stores a real request', async () => {
    const { ctrl, create } = make();
    await ctrl.submit(await validateDemo({ ...goodDemo, interests: ['bim', 'api'], companySize: '51-200', phone: '' }));
    const dto = create.mock.calls[0][0] as DemoRequestDto;
    expect(dto.interests).toEqual(['bim', 'api']);
    expect(dto.phone).toBeUndefined(); // a blank optional field is treated as not given
  });
  it('drops bots silently: trap field filled or sent too fast', async () => {
    const { ctrl, create } = make();
    await ctrl.submit(await validateDemo({ ...goodDemo, website: 'spam.example' }));
    await ctrl.submit(await validateDemo({ ...goodDemo, elapsedMs: 400 }));
    expect(create).not.toHaveBeenCalled();
  });
  it('rejects bad input', async () => {
    await expect(validateDemo({ ...goodDemo, email: 'not-an-email' })).rejects.toThrow();
    await expect(validateDemo({ ...goodDemo, interests: ['hacking'] })).rejects.toThrow();
    await expect(validateDemo({ ...goodDemo, companySize: 'lots' })).rejects.toThrow();
    await expect(validateDemo({ ...goodDemo, extra: 'x' })).rejects.toThrow();
  });
});

describe('DemoRequestsService', () => {
  function make(ownerEmails: string[], ownerCompanies: string[], owners: { id: string; companyId: string }[]) {
    const queries: string[] = [];
    const sql = jest.fn((strings: TemplateStringsArray) => {
      const text = strings.join('?');
      queries.push(text);
      if (/INSERT INTO demo_requests/.test(text)) return Promise.resolve([{ id: 'd1' }]);
      if (/FROM users/.test(text)) return Promise.resolve(owners);
      return Promise.resolve([]);
    });
    const db = { withSystemBypass: jest.fn((fn: (s: unknown) => unknown) => fn(sql)) };
    const owner = { ownerEmails, ownerCompanyIds: ownerCompanies };
    const notifications = { create: jest.fn().mockResolvedValue({}) };
    const svc = new DemoRequestsService(db as never, owner as never, notifications as never);
    return { svc, notifications, queries };
  }
  const dto = { name: 'Sara Ahmed', email: 'Sara@Example.com', company: 'Gulf Builders', elapsedMs: 9000, companySize: '51-200' } as DemoRequestDto;

  it('stores the request and notifies each verified owner in the app only, never by email', async () => {
    const { svc, notifications, queries } = make(['owner@m4os.com'], ['c1'], [{ id: 'u1', companyId: 'c1' }]);
    await expect(svc.create(dto)).resolves.toEqual({ id: 'd1' });
    expect(queries.some((q) => /INSERT INTO demo_requests/.test(q))).toBe(true);
    expect(notifications.create).toHaveBeenCalledWith('c1', expect.objectContaining({
      userId: 'u1', type: 'demo_request', resourceType: 'demo_request', resourceId: 'd1', inAppOnly: true,
      title: 'Demo request: Sara Ahmed (Gulf Builders)',
    }));
  });
  it('still stores the request when no owner is configured', async () => {
    const { svc, notifications } = make([], [], []);
    await expect(svc.create(dto)).resolves.toEqual({ id: 'd1' });
    expect(notifications.create).not.toHaveBeenCalled();
  });
  it('a failed notification never fails the visitor\'s request', async () => {
    const { svc, notifications } = make(['owner@m4os.com'], ['c1'], [{ id: 'u1', companyId: 'c1' }]);
    notifications.create.mockRejectedValueOnce(new Error('socket down'));
    await expect(svc.create(dto)).resolves.toEqual({ id: 'd1' });
  });
});

describe('incident input', () => {
  it('accepts a valid incident and refuses unknown components or impacts', async () => {
    await expect(validateIncident({ title: 'Slow uploads', impact: 'minor', components: ['storage'], message: 'Looking into it' })).resolves.toBeDefined();
    await expect(validateIncident({ title: 'Slow uploads', impact: 'minor', components: ['mainframe'], message: 'Looking' })).rejects.toThrow();
    await expect(validateIncident({ title: 'Slow uploads', impact: 'apocalyptic', components: ['storage'], message: 'Looking' })).rejects.toThrow();
    await expect(validateIncident({ title: 'Slow uploads', impact: 'minor', components: [], message: 'Looking' })).rejects.toThrow();
  });
});

describe('access', () => {
  it('the status summary and the demo form are public; the admin screens are Platform Owner only, hidden', () => {
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, StatusController.prototype.summary)).toBe(true);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, DemoRequestsController.prototype.submit)).toBe(true);
    expect(Reflect.getMetadata(PLATFORM_OWNER_ONLY_KEY, WebsiteAdminController)).toBe('hidden');
    for (const m of Object.getOwnPropertyNames(WebsiteAdminController.prototype).filter((n) => n !== 'constructor')) {
      expect(Reflect.getMetadata(IS_PUBLIC_KEY, (WebsiteAdminController.prototype as unknown as Record<string, object>)[m])).toBeUndefined();
    }
  });
});

describe('StatusProbeService', () => {
  it('writes nothing when another instance holds this round', async () => {
    const sql = jest.fn((strings: TemplateStringsArray) => {
      const text = strings.join('?');
      if (/pg_try_advisory_xact_lock/.test(text)) return Promise.resolve([{ got: false }]);
      return Promise.resolve([]);
    });
    const db = { withSystemBypass: jest.fn((fn: (s: unknown) => unknown) => fn(sql)) };
    const svc = new StatusProbeService(db as never, {} as never, { get: jest.fn() } as never, {} as never);
    await expect(svc.record([{ component: 'api', ok: true, latencyMs: null }])).resolves.toBe(false);
    expect(sql.mock.calls.some((c) => /INSERT/.test((c[0] as TemplateStringsArray).join('')))).toBe(false);
  });
  it('writes one row per component when it holds the round and nothing was written in the last 4 minutes', async () => {
    const inserts: unknown[][] = [];
    const sql = jest.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join('?');
      if (/pg_try_advisory_xact_lock/.test(text)) return Promise.resolve([{ got: true }]);
      if (/INSERT INTO status_checks/.test(text)) inserts.push(values);
      return Promise.resolve([]);
    });
    const db = { withSystemBypass: jest.fn((fn: (s: unknown) => unknown) => fn(sql)) };
    const svc = new StatusProbeService(db as never, {} as never, { get: jest.fn() } as never, {} as never);
    await expect(svc.record([{ component: 'api', ok: true, latencyMs: null }, { component: 'storage', ok: false, latencyMs: 8000 }])).resolves.toBe(true);
    expect(inserts).toEqual([['api', true, null], ['storage', false, 8000]]);
  });
  it('alerts the owner when a component goes down and when it recovers, never on every round', () => {
    const alerts = { notify: jest.fn() };
    const svc = new StatusProbeService({} as never, {} as never, { get: jest.fn() } as never, {} as never, alerts as never);
    const round = (database: boolean, api = true) => svc.alertOnChange([
      { component: 'api', ok: api, latencyMs: null }, { component: 'database', ok: database, latencyMs: 3 },
    ]);
    round(true);                        // first round, all up: nothing
    expect(alerts.notify).not.toHaveBeenCalled();
    round(false);                       // database goes down
    round(false);                       // still down: no repeat
    expect(alerts.notify).toHaveBeenCalledTimes(1);
    expect(alerts.notify.mock.calls[0][0]).toBe('status:database');
    expect(alerts.notify.mock.calls[0][1]).toMatchObject({ title: 'M4OS down: Project data', priority: 'urgent' });
    round(true);                        // recovers
    expect(alerts.notify).toHaveBeenCalledTimes(2);
    expect(alerts.notify.mock.calls[1][1]).toMatchObject({ title: 'M4OS recovered: Project data' });
  });
  it('alerts at once for a component that is already down on the first round after start-up', () => {
    const alerts = { notify: jest.fn() };
    const svc = new StatusProbeService({} as never, {} as never, { get: jest.fn() } as never, {} as never, alerts as never);
    svc.alertOnChange([{ component: 'storage', ok: false, latencyMs: 8000 }]);
    expect(alerts.notify).toHaveBeenCalledWith('status:storage', expect.objectContaining({ title: 'M4OS down: File storage' }));
  });
  it('sends no host name or error text in an alert', () => {
    const alerts = { notify: jest.fn() };
    const svc = new StatusProbeService({} as never, {} as never, { get: jest.fn() } as never, {} as never, alerts as never);
    svc.alertOnChange([{ component: 'database', ok: false, latencyMs: 1 }]);
    const { title, message } = alerts.notify.mock.calls[0][1];
    expect(`${title} ${message}`).not.toMatch(/dpg-|\d+\.\d+\.\d+\.\d+|error/i);
  });
});

describe('migration 140', () => {
  const sql = readFileSync(join(__dirname, '../../database/migrations/140_website_status_and_demo_requests.sql'), 'utf8').replace(/^\s*--.*$/gm, '');
  it('is additive: new tables only, each with forced system-bypass-only row-level security', () => {
    expect(sql).not.toMatch(/\bTRUNCATE\b|\bDELETE\s+FROM\b|\bUPDATE\s+\w+\s+SET\b|\bDROP\s+(TABLE|COLUMN)\b|ALTER\s+TABLE\s+(?!%I)\w+/i);
    for (const t of ['status_checks', 'status_incidents', 'status_incident_updates', 'demo_requests']) {
      expect(sql).toMatch(new RegExp(`CREATE TABLE IF NOT EXISTS ${t} \\(`));
      expect(sql).toContain(`'${t}'`);
    }
    expect(sql).toMatch(/FORCE ROW LEVEL SECURITY/);
    expect(sql).not.toMatch(/tenant_isolation/);
  });
});
