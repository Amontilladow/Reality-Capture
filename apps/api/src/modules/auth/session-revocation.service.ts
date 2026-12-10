import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import ms from 'ms';

// M-1 fix (KNOWN_ISSUES_AND_REMEDIATION.md): deactivating a user correctly
// revoked their refresh tokens, but JwtStrategy.validate() did no DB/cache
// lookup at all; an already-issued access token stayed valid for its full
// remaining access-token lifetime after deactivation, live-reproduced and
// left OPEN by the 2026-10-09 audit (M-1) as a documented residual-risk
// trade-off, pending an owner decision on exactly this kind of cheap
// deny-list check. Mirrors AiUsageService's own Redis client construction
// (same redis.host/port/password config, same ioredis instance pattern);
// a short-TTL deny-list entry per deactivated user, checked once per
// request by JwtStrategy, not a DB round trip on every authenticated
// request in the app.
// Stable token for log-based alerting. Create an alert rule on this exact string in the log platform.
export const REDIS_INVALIDATION_ALERT = 'SECURITY_ALERT[redis-session-invalidation-failed]';

@Injectable()
export class SessionRevocationService implements OnModuleDestroy {
  private readonly logger = new Logger(SessionRevocationService.name);
  private readonly redis: Redis;

  constructor(private readonly config: ConfigService) {
    this.redis = new Redis({
      host: this.config.get('redis.host'),
      port: this.config.get('redis.port'),
      password: this.config.get('redis.password'),
      lazyConnect: false,
      // Phase 2 verification: fail fast. With ioredis defaults a command issued while Redis is down
      // waits for ~20 reconnect attempts (about ten seconds) before it rejects, and isDenied() runs
      // on every authenticated request, so a Redis outage stalled the whole API. isDenied() fails
      // open anyway; rejecting at once changes only how long that takes, not the outcome.
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 2000,
      commandTimeout: 1000,
      retryStrategy: (times: number) => Math.min(times * 100, 1000),
    });
    this.redis.on('error', (err) => this.logger.warn(`Redis connection error: ${err.message}`));
  }

  onModuleDestroy() {
    this.redis.disconnect();
  }

  private key(userId: string): string {
    return `auth:deactivated:${userId}`;
  }

  // Called the moment a user is deactivated (UsersService.deactivate()).
  // TTL is the configured access-token lifetime plus a 60s safety margin
  // for clock skew between this process and whichever one verified the
  // token; once that window passes, any access token issued before
  // deactivation would have expired under JwtStrategy's own
  // ignoreExpiration: false check anyway, so the deny-list entry never
  // needs to outlive it.
  //
  // Owner decision (3 Dec 2026): the committed database change is authoritative. This write is
  // best-effort and NEVER throws, so a deactivation that has already committed is always reported as a
  // success. It retries twice (SET is idempotent, so a retry or a repeated deactivation is harmless),
  // and on final failure logs one ERROR line carrying the stable alert tag below. Safety then rests on
  // SessionFreshnessGuard, which reads is_active from the database on every request (mode 'all'), so a
  // missing deny-list entry cannot keep a deactivated user's access token alive. Returns whether the
  // entry was written.
  async denyFutureAccess(userId: string): Promise<boolean> {
    const ttlMs = ms(this.config.get<string>('jwt.accessExpiresIn') ?? '15m') + 60_000;
    const delays = [0, 150, 400];
    let lastError: Error | undefined;
    for (const delay of delays) {
      if (delay) await new Promise((r) => setTimeout(r, delay));
      try {
        await this.redis.set(this.key(userId), '1', 'PX', ttlMs);
        return true;
      } catch (err) {
        lastError = err as Error;
      }
    }
    this.logger.error(`${REDIS_INVALIDATION_ALERT} deny-list write failed after ${delays.length} attempts for user ${userId}: ${lastError?.message}. The database change stands; the per-request database freshness check enforces it.`);
    return false;
  }

  // Called when a deactivated account is brought back (re-invited or set active again). Without this, the deny-list
  // entry written at deactivation keeps rejecting every token for this user, even ones issued after they returned,
  // until its TTL runs out. Best-effort like denyFutureAccess: the database state is authoritative.
  async allowFutureAccess(userId: string): Promise<void> {
    try {
      await this.redis.del(this.key(userId));
    } catch (err) {
      this.logger.warn(`Could not clear the deactivation deny-list entry for user ${userId}: ${(err as Error).message}. It expires on its own.`);
    }
  }

  // Fails OPEN on a Redis outage: an auth-path dependency that fails
  // closed here would lock every user in the company out of the entire
  // app on a Redis blip, which is a strictly worse outcome than the
  // pre-existing, already-documented 15-minute residual-access window
  // this check exists to narrow; it degrades back to that prior
  // behavior, not to a new failure mode.
  async isDenied(userId: string): Promise<boolean> {
    try {
      return (await this.redis.exists(this.key(userId))) === 1;
    } catch (err) {
      this.logger.warn(`Redis unavailable for deactivation deny-list check, failing open: ${(err as Error).message}`);
      return false;
    }
  }
}
