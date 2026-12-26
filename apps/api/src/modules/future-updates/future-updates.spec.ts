import { readdirSync } from 'fs';
import { join } from 'path';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { PlatformOwnerGuard, PLATFORM_OWNER_ONLY_KEY } from '../../common/platform-owner/platform-owner.guard';
import { APPROVED_MIGRATION_CEILING, HELD_MIGRATION_NUMBERS } from '../../database/migration-selection';
import { FUTURE_UPDATES, futureUpdatesView } from './future-updates.registry';
import { FutureUpdatesController } from './future-updates.controller';

const env = (vars: Record<string, string>) => (k: string) => vars[k];
const byId = (view: ReturnType<typeof futureUpdatesView>, id: string) => view.find((v) => v.id === id)!;

describe('Future updates (Platform Owner only)', () => {
  it('the list is hidden (404) from everyone but the verified Platform Owner', () => {
    expect(Reflect.getMetadata(PLATFORM_OWNER_ONLY_KEY, FutureUpdatesController)).toBe('hidden');
    expect(Reflect.getMetadata(GUARDS_METADATA, FutureUpdatesController)).toContain(PlatformOwnerGuard);
  });

  it('every entry is complete: unique id, one-line summary, why, steps, valid status and date', () => {
    const ids = new Set<string>();
    for (const f of FUTURE_UPDATES) {
      expect(ids.has(f.id)).toBe(false);
      ids.add(f.id);
      expect(f.name.trim()).not.toBe('');
      expect(f.summary).not.toMatch(/\n/);
      expect(f.why.trim()).not.toBe('');
      expect(f.steps.length).toBeGreaterThan(0);
      expect(['off', 'held', 'not_built']).toContain(f.status);
      if (f.since) expect(Number.isNaN(Date.parse(f.since))).toBe(false);
      if (f.status === 'not_built') expect(f.live).toBeUndefined();
      if (f.migrations?.length) expect(f.needs).toContain('migration');
    }
  });

  // Keeps the list from going stale: a migration that is held without an entry here fails the build.
  it('every held migration (pending folder, held list or above the ceiling) has an entry', () => {
    const listed = new Set(FUTURE_UPDATES.flatMap((f) => f.migrations ?? []));
    const pending = readdirSync(join(__dirname, '../../database/pending-migrations'))
      .map((name) => Number.parseInt(name, 10))
      .filter((n) => Number.isFinite(n));
    const above = readdirSync(join(__dirname, '../../database/migrations'))
      .map((name) => Number.parseInt(name, 10))
      .filter((n) => Number.isFinite(n) && n > APPROVED_MIGRATION_CEILING);
    for (const n of [...pending, ...above, ...HELD_MIGRATION_NUMBERS]) expect(listed.has(n)).toBe(true);
  });

  it('with nothing set, every switch reads off (plan limits stay off as decided on 20 Dec 2026)', () => {
    const view = futureUpdatesView(env({}));
    for (const v of view.filter((x) => x.checkedBy === 'server')) expect(v.onNow).toBe(false);
    expect(byId(view, 'today-board').checkedBy).toBe('web');
    expect(byId(view, 'telegram-bot')).toMatchObject({ onNow: null, checkedBy: 'none' });
  });

  it('reads a switch as on only when it really is on', () => {
    const view = futureUpdatesView(env({
      ENGINEERING_TOOLS_PUBLIC: 'TRUE', CAD_AGENT_ENABLED: 'true', OPENINBOX_ENABLED: 'true',
      STRIPE_SECRET_KEY: 'sk_test_placeholder', VAPID_PUBLIC_KEY: 'p', VAPID_PRIVATE_KEY: 'q',
    }));
    expect(byId(view, 'toolbox-for-everyone').onNow).toBe(true);
    expect(byId(view, 'cad-workstation-step').onNow).toBe(true);
    expect(byId(view, 'browser-push').onNow).toBe(true);
    // A placeholder key is not a connected payment account.
    expect(byId(view, 'online-payments').onNow).toBe(false);
    // The switch alone is not enough while migration 138 is held.
    expect(byId(view, 'openinbox-intake').onNow).toBe(APPROVED_MIGRATION_CEILING >= 138 && !HELD_MIGRATION_NUMBERS.has(138));
  });

  it('never returns a setting value, only booleans', () => {
    const secret = 'sk_live_qq7value7qq';
    const json = JSON.stringify(futureUpdatesView(env({ STRIPE_SECRET_KEY: secret, WHATSAPP_ACCESS_TOKEN: 'tok_qq7value7qq', LIVEKIT_API_SECRET: 'lk_qq7value7qq' })));
    expect(json).not.toContain('qq7value7qq');
    expect(byId(futureUpdatesView(env({ STRIPE_SECRET_KEY: secret })), 'online-payments').onNow).toBe(true);
    expect(json).not.toContain('"live"');
  });

  // Owner's ask, 26 Dec 2026: OpenInbox and Superset first, plus every hidden service like WhatsApp.
  it('lists OpenInbox and Superset first, and the hidden services such as WhatsApp', () => {
    expect(FUTURE_UPDATES.slice(0, 2).map((f) => f.id)).toEqual(['openinbox-intake', 'superset-bi']);
    for (const id of ['whatsapp-alerts', 'video-meetings', 'browser-push', 'phone-push', 'mail-page', 'smtp-email', 'tracing']) {
      expect(FUTURE_UPDATES.some((f) => f.id === id)).toBe(true);
    }
  });

  it('a check that throws reads as off instead of failing the page', () => {
    const view = futureUpdatesView(env({}), [{ ...FUTURE_UPDATES[0], live: () => { throw new Error('x'); } }]);
    expect(view[0].onNow).toBe(false);
  });

  it('the controller answers with the list', () => {
    const c = new FutureUpdatesController({ get: () => undefined } as never);
    const res = c.list() as unknown as { data: unknown[] };
    expect(Array.isArray(res.data ?? res)).toBe(true);
  });
});
