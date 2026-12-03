/**
 * Operator tool: issue a one-time company-registration invitation.
 *
 *   pnpm --filter api exec ts-node scripts/create-company-invite.ts <invitedEmail> [daysValid=7] [note]
 *
 * Requires DB_* environment variables (same ones the API and db:migrate use) and migration 106
 * applied. Prints the token ONCE; only its SHA-256 hash is stored, so it cannot be recovered
 * later. Give the token to the invitee out-of-band (they open /register-company?invite=<token>
 * and must register with exactly this email). This is deliberately a local operator script and
 * not an HTTP endpoint, so there is no remote way to mint invitations and no shared admin secret.
 */
import { randomBytes, createHash } from 'crypto';
import { join } from 'path';
import postgres from 'postgres';
import * as dotenv from 'dotenv';

dotenv.config({ path: join(__dirname, '../.env.local') });
dotenv.config({ path: join(__dirname, '../.env') });

async function main() {
  const [email, daysArg, ...noteParts] = process.argv.slice(2);
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    console.error('Usage: create-company-invite.ts <invitedEmail> [daysValid=7] [note]');
    process.exit(1);
  }
  const days = Math.min(Math.max(parseInt(daysArg ?? '7', 10) || 7, 1), 30);
  const token = randomBytes(32).toString('hex'); // 64 hex chars
  const hash = createHash('sha256').update(token).digest('hex');

  const sql = postgres({
    host: process.env.DB_HOST ?? 'localhost',
    port: parseInt(process.env.DB_PORT ?? '5432', 10),
    database: process.env.DB_NAME ?? 'engineeringos',
    username: process.env.DB_MIGRATOR_USER ?? process.env.DB_USER ?? 'postgres',
    password: process.env.DB_MIGRATOR_PASSWORD ?? process.env.DB_PASSWORD ?? 'postgres',
    ssl: process.env.DB_SSL === 'true' ? 'require' : false,
    max: 1,
  });
  try {
    await sql.begin(async (tx) => {
      await tx`SELECT set_config('app.system_bypass', 'true', true)`;
      await tx`
        INSERT INTO company_registration_invites (token_hash, invited_email, note, expires_at)
        VALUES (${hash}, ${email.toLowerCase()}, ${noteParts.join(' ') || null}, NOW() + (${days} || ' days')::interval)
      `;
    });
    console.log(`Invitation created for ${email.toLowerCase()} (valid ${days} days). Token (shown once):\n\n${token}\n`);
  } finally {
    await sql.end();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
