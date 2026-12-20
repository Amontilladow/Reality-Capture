import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../../../database/database.service';
import type { CompanyRole } from '@engineeringos/types';
import { isAtLeast } from '../workforce-role.util';
import type { EnrollDeviceDto } from './dto/enroll-device.dto';
import type { HeartbeatDeviceDto } from './dto/heartbeat-device.dto';

@Injectable()
export class DevicesService {
  constructor(private readonly db: DatabaseService) {}

  async enroll(companyId: string, userId: string, dto: EnrollDeviceDto) {
    const [device] = await this.db.withTenant(companyId, sql => sql`
      INSERT INTO devices (company_id, user_id, platform, hostname, device_fingerprint, agent_version, last_seen_at)
      VALUES (${companyId}, ${userId}, ${dto.platform}, ${dto.hostname ?? null}, ${dto.deviceFingerprint ?? null}, ${dto.agentVersion ?? null}, NOW())
      RETURNING id, user_id, platform, hostname, agent_version, enrolled_at, last_seen_at, is_active`);
    return device;
  }

  // Workforce is super-admin-only (controllers carry @RequireExactRoles('super_admin')), so in practice this
  // lists every company device. The own-devices branch stays as defense in depth for any other caller.
  // Explicit columns: token_hash must never leave the server.
  async list(companyId: string, userId: string, companyRole: CompanyRole) {
    const all = isAtLeast(companyRole, 'company_admin');
    return this.db.withTenant(companyId, sql => all
      ? sql`
        SELECT d.id, d.user_id, TRIM(u.first_name || ' ' || u.last_name) AS user_name, u.email AS user_email,
          d.platform, d.hostname, d.agent_version, d.os_version, d.enrolled_at, d.last_seen_at, d.is_active, d.revoked_at
        FROM devices d LEFT JOIN users u ON u.id = d.user_id
        ORDER BY d.revoked_at IS NOT NULL, d.last_seen_at DESC NULLS LAST`
      : sql`
        SELECT d.id, d.user_id, d.platform, d.hostname, d.agent_version, d.os_version, d.enrolled_at, d.last_seen_at,
          d.is_active, d.revoked_at
        FROM devices d WHERE user_id = ${userId}
        ORDER BY d.last_seen_at DESC NULLS LAST`);
  }

  async heartbeat(companyId: string, userId: string, companyRole: CompanyRole, deviceId: string, dto: HeartbeatDeviceDto) {
    const device = await this.assertAccess(companyId, userId, companyRole, deviceId);
    const [updated] = await this.db.withTenant(companyId, sql => sql`
      UPDATE devices SET last_seen_at = NOW(), agent_version = COALESCE(${dto.agentVersion ?? null}, agent_version)
      WHERE id = ${device.id} RETURNING id, last_seen_at, agent_version`);
    return updated;
  }

  async revoke(companyId: string, userId: string, companyRole: CompanyRole, deviceId: string) {
    const device = await this.assertAccess(companyId, userId, companyRole, deviceId);
    const [revoked] = await this.db.withTenant(companyId, sql => sql`
      UPDATE devices SET is_active = false, revoked_at = NOW(), revoked_by = ${userId}
      WHERE id = ${device.id} RETURNING id, user_id, hostname, is_active, revoked_at`);
    return revoked;
  }

  private async assertAccess(companyId: string, userId: string, companyRole: CompanyRole, deviceId: string) {
    const [device] = await this.db.withTenant(companyId, sql => sql`
      SELECT * FROM devices WHERE id = ${deviceId}`);
    if (!device) throw new NotFoundException({ code: 'DEVICE_NOT_FOUND', message: 'Device not found.' });
    if (device.userId !== userId && !isAtLeast(companyRole, 'company_admin')) {
      throw new ForbiddenException({ code: 'NOT_DEVICE_OWNER', message: 'You do not own this device.' });
    }
    return device;
  }
}
