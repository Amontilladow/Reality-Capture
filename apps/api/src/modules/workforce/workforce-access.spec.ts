import 'reflect-metadata';
import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { COMPANY_ROLES, type CompanyRole } from '@engineeringos/types';
import { WorkforceModule } from './workforce.module';
import { EXACT_ROLES_KEY } from '../../common/decorators/require-exact-roles.decorator';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { ExactRolesGuard } from '../../common/guards/exact-roles.guard';
import { GLOBAL_GUARDS } from '../../global-guards';
import { WorkforceAgentApiController } from './agent/workforce-agent-api.controller';
import { CalendarConnectionsController } from './calendar-integration/calendar-connections.controller';
import { DevicesService } from './devices/devices.service';

// Moe, Dec 20 2026: "Workforce ... to be visible by the super admin only, no other person should access it".
// These tests fail if any workforce route a person can call with their session is reachable by any role
// other than super_admin.

type Ctor = new (...args: never[]) => object;
const controllers = (Reflect.getMetadata('controllers', WorkforceModule) as Ctor[]);

// Not "workforce data" routes:
// - WorkforceAgentApiController: the Windows agent's device-token API. Write-only, own employee only (its spec).
// - CalendarConnectionsController: /me/calendar-connections, everyone's personal My workspace calendar.
const EXEMPT = new Set<Ctor>([WorkforceAgentApiController as unknown as Ctor, CalendarConnectionsController as unknown as Ctor]);

function routes() {
  const out: { ctrl: Ctor; name: string; handler: object; path: string }[] = [];
  for (const ctrl of controllers) {
    if (EXEMPT.has(ctrl)) continue;
    const proto = ctrl.prototype as Record<string, unknown>;
    for (const name of Object.getOwnPropertyNames(proto)) {
      const handler = proto[name];
      if (name === 'constructor' || typeof handler !== 'function') continue;
      if (Reflect.getMetadata(METHOD_METADATA, handler) === undefined) continue;   // not a route
      out.push({ ctrl, name, handler, path: `${Reflect.getMetadata(PATH_METADATA, ctrl)}/${Reflect.getMetadata(PATH_METADATA, handler)}` });
    }
  }
  return out;
}

describe('Workforce is super admin only', () => {
  const reflector = new Reflector();

  it('covers every workforce controller', () => {
    expect(controllers.length).toBeGreaterThanOrEqual(13);
    expect(routes().length).toBeGreaterThan(30);
  });

  it('every session route requires exactly super_admin (public OAuth callbacks aside)', () => {
    const offenders: string[] = [];
    for (const r of routes()) {
      const isPublic = reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [r.handler as never, r.ctrl]);
      if (isPublic) continue;
      const roles = reflector.getAllAndOverride<CompanyRole[]>(EXACT_ROLES_KEY, [r.handler as never, r.ctrl]);
      if (JSON.stringify(roles) !== JSON.stringify(['super_admin'])) offenders.push(`${r.ctrl.name}.${r.name} (${r.path}) -> ${JSON.stringify(roles)}`);
    }
    expect(offenders).toEqual([]);
  });

  it('the only public routes are the OAuth callback, which reads no workforce data', () => {
    const pub = routes().filter(r => reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [r.handler as never, r.ctrl])).map(r => r.path);
    expect(pub).toEqual(['workforce/calendar-integration/google-calendar/callback']);
  });

  it('ExactRolesGuard runs in the global chain and refuses every other role, company_admin included', () => {
    expect(GLOBAL_GUARDS.some(g => g.guard === ExactRolesGuard)).toBe(true);
    const guard = new ExactRolesGuard(reflector);
    const screenshots = routes().find(r => r.path === 'workforce/screenshots/:userId')!;
    const ctx = (role: string) => ({
      getHandler: () => screenshots.handler, getClass: () => screenshots.ctrl,
      switchToHttp: () => ({ getRequest: () => ({ user: { id: 'u', companyId: 'c', companyRole: role } }) }),
    }) as unknown as ExecutionContext;
    expect(guard.canActivate(ctx('super_admin'))).toBe(true);
    for (const role of COMPANY_ROLES.filter(r => r !== 'super_admin')) {
      expect(() => guard.canActivate(ctx(role))).toThrow(ForbiddenException);
    }
  });
});

describe('Workforce device list', () => {
  it('never returns the device token hash', async () => {
    let text = '';
    const sql = (s: TemplateStringsArray) => { text = s.join('?'); return Promise.resolve([]); };
    const db = { withTenant: (_c: string, cb: (q: unknown) => unknown) => cb(sql) };
    await new DevicesService(db as never).list('co-1', 'u-1', 'super_admin');
    expect(text).not.toMatch(/token_hash|\*/);
  });
});
