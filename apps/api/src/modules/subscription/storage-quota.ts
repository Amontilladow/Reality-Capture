import type { DatabaseService } from '../../database/database.service';

// The ONE storage-quota rule. Only capture uploads are checked and counted today (CapturesService calls this before
// signing an upload and again with the verified size before registering it; TenancyService.incrementStorage /
// decrementStorage keep companies.storage_used_bytes). Other upload types are not checked by design for now; any that
// start enforcing a quota must call this function, not a copy of it.
//
// Rule: limit = the company's custom_storage_bytes override if set, otherwise its plan's max_storage_bytes; no limit
// (null) means unlimited. Refused when used + additionalBytes would exceed the limit. Trial expiry is not part of this
// rule (it is enforced on projects and users in SubscriptionService.checkLimit).
export const STORAGE_LIMIT_REACHED_MESSAGE = 'Storage limit reached. Delete captures or upgrade your plan.';

export async function checkStorageQuota(
  db: DatabaseService, companyId: string, additionalBytes: number,
): Promise<{ allowed: boolean; reason?: string }> {
  // withTenant is required: companies and company_subscriptions carry the tenant_isolation RLS policy, so a plain
  // db.query() would see no row and every upload would be refused as 'Company not found.'.
  const [data] = await db.withTenant(companyId, sql => sql`
    SELECT c.storage_used_bytes,
           COALESCE(cs.custom_storage_bytes, sp.max_storage_bytes) AS max_bytes
    FROM companies c
    LEFT JOIN company_subscriptions cs ON cs.company_id = c.id
    LEFT JOIN subscription_plans sp ON sp.id = cs.plan_id
    WHERE c.id = ${companyId}
  `);
  if (!data) return { allowed: false, reason: 'Company not found.' };
  if (data.maxBytes === null) return { allowed: true }; // unlimited
  if (Number(data.storageUsedBytes) + additionalBytes > Number(data.maxBytes)) {
    return { allowed: false, reason: STORAGE_LIMIT_REACHED_MESSAGE };
  }
  return { allowed: true };
}
