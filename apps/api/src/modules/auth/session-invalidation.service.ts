import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter } from 'events';
import Redis from 'ioredis';
import ms from 'ms';
import { REDIS_INVALIDATION_ALERT } from './session-revocation.service';

export type InvalidationReason = 'role_changed' | 'deactivated' | 'approved';

// Security remediation (Phase 2): immediate invalidation of already-issued access tokens.
//
// A role change used to take effect only when the user's 15-minute access token expired and was
// refreshed. This service records "tokens issued before <time> are stale" per user in Redis. The
// SessionFreshnessGuard turns a stale token into HTTP 401 TOKEN_STALE; web, mobile and desktop
// clients already refresh once on any 401, so the user simply gets a token carrying the current
// role. The key only has to outlive the longest possible access token (lifetime + 60 s margin).
//
// Redis failure policy (documented, tested): staleness checks FAIL OPEN, the same policy as the
// existing deactivation deny-list, because failing closed would lock every user out on a Redis
// blip. The gap this leaves is closed for the highest-privilege roles by SessionFreshnessGuard's
// database check, which does not use Redis.
//
// Also the in-process notification point for live chat sockets: user sessions invalidated, or a
// user's access to one project revoked (member removed, grant revoked). The deployment is a single
// API instance; if it is ever scaled out, replace the EventEmitter with Redis pub/sub.
@Injectable()
export class SessionInvalidationService implements OnModuleDestroy {
  private readonly logger = new Logger(SessionInvalidationService.name);
  private readonly redis: Redis;
  private readonly events = new EventEmitter();

  constructor(private readonly config: ConfigService) {
    this.redis = new Redis({
      host: this.config.get('redis.host'),
      port: this.config.get('redis.port'),
      password: this.config.get('redis.password'),
      lazyConnect: false,
      // Fail fast. With ioredis defaults a command issued while Redis is down waits for ~20
      // reconnect attempts (about ten seconds) before it rejects, which would stall every
      // authenticated request during an outage. These checks fail open anyway, so there is nothing
      // to gain by waiting: with the offline queue off, a command rejects immediately while the
      // connection is down and the client keeps reconnecting in the background.
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 2000,
      commandTimeout: 1000,
      retryStrategy: (times: number) => Math.min(times * 100, 1000), // reconnect within about a second once Redis is back
    });
    this.redis.on('error', (err) => this.logger.warn(`Redis connection error: ${err.message}`));
  }

  onModuleDestroy() {
    this.redis.disconnect();
  }

  private key(userId: string): string {
    return `auth:invalidate-before:${userId}`;
  }

  // Never throws: a role change or deactivation must not fail because Redis is down.
  async invalidateUserSessions(userId: string, reason: InvalidationReason): Promise<void> {
    const ttlMs = ms(this.config.get<string>('jwt.accessExpiresIn') ?? '15m') + 60_000;
    try {
      await this.redis.set(this.key(userId), String(Math.floor(Date.now() / 1000)), 'PX', ttlMs);
    } catch (err) {
      this.logger.error(`${REDIS_INVALIDATION_ALERT} could not record session invalidation (${reason}) for user ${userId}: ${(err as Error).message}. The database change stands; the per-request database freshness check enforces it.`);
    }
    this.events.emit('user-invalidated', userId, reason);
  }

  // True when the token was issued before the user's invalidation time. Second resolution: a token
  // minted in the same second as the change is not flagged (it is at most one second old and was
  // issued after the database change in the normal refresh flow).
  async isStale(userId: string, issuedAtSeconds: number | undefined): Promise<boolean> {
    if (!issuedAtSeconds) return false;
    try {
      const value = await this.redis.get(this.key(userId));
      if (!value) return false;
      return issuedAtSeconds < parseInt(value, 10);
    } catch (err) {
      this.logger.warn(`Redis unavailable for session staleness check, failing open: ${(err as Error).message}`);
      return false;
    }
  }

  projectAccessRevoked(userId: string, projectId: string): void {
    this.events.emit('project-access-revoked', userId, projectId);
  }

  onUserInvalidated(listener: (userId: string, reason: InvalidationReason) => void): void {
    this.events.on('user-invalidated', listener);
  }

  onProjectAccessRevoked(listener: (userId: string, projectId: string) => void): void {
    this.events.on('project-access-revoked', listener);
  }
}
