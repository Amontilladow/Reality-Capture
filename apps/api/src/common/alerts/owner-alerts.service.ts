import { Injectable, Logger } from '@nestjs/common';
import { sendOwnerAlert, type OwnerAlert } from './owner-alert';

/**
 * Nest wrapper around sendOwnerAlert with a per-key cooldown, so a condition that repeats (the same AI credit error on
 * every request, say) alerts once per window instead of on every occurrence. The cooldown is per API instance.
 */
@Injectable()
export class OwnerAlertsService {
  private readonly logger = new Logger(OwnerAlertsService.name);
  private readonly lastSent = new Map<string, number>();

  /**
   * Fire and forget: returns at once. `key` groups repeats; nothing is sent for the same key within `cooldownMs`.
   * Returns whether an alert was handed to ntfy (false when in cooldown).
   */
  notify(key: string, alert: OwnerAlert, cooldownMs = 0, now = Date.now()): boolean {
    const last = this.lastSent.get(key);
    if (last !== undefined && now - last < cooldownMs) return false;
    this.lastSent.set(key, now);
    void sendOwnerAlert(alert).then((sent) => {
      if (!sent && process.env.OWNER_ALERT_NTFY_URL) this.logger.warn(`Owner alert "${key}" was not accepted by ntfy`);
    });
    return true;
  }
}
