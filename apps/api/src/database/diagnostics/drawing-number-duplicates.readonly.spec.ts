import { readFileSync } from 'fs';
import { join } from 'path';

// Guard: the production duplicate-detection script must stay strictly read-only.
describe('drawing-number-duplicates.readonly.sql', () => {
  const sql = readFileSync(join(__dirname, 'drawing-number-duplicates.readonly.sql'), 'utf8');
  const code = sql.split('\n').filter((l) => !/^\s*--/.test(l)).join('\n');

  it('runs inside a READ ONLY transaction that is rolled back', () => {
    expect(code).toMatch(/^\s*BEGIN READ ONLY;/m);
    expect(code.trim().endsWith('ROLLBACK;')).toBe(true);
    expect(code).not.toMatch(/\bCOMMIT\b/i);
  });
  it('contains no INSERT, UPDATE, DELETE, DDL or other mutating statement', () => {
    expect(code).not.toMatch(/\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|CREATE|GRANT|REVOKE|VACUUM|COPY|CALL|DO|LOCK|REINDEX|REFRESH)\b/i);
  });
  it('only sets the transaction-local RLS flag, nothing else', () => {
    const calls = code.match(/set_config\([^)]*\)/gi) ?? [];
    expect(calls).toEqual(["set_config('app.system_bypass', 'true', true)"]);
  });
  it('is not picked up by the migration runner (not in migrations/ or pending-migrations/)', () => {
    expect(__dirname).not.toMatch(/migrations/);
  });
});
