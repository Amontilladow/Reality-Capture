import type { DatabaseService } from '../../database/database.service';

// Carries an external token holder's real identity into the audit row an
// already-existing internal method (respond/decideReview/addComment) would
// write anyway, so an action taken through an rfi_external_access link
// attributes to that identity in metadata rather than silently looking
// like a real employee acted. Trailing, optional, undefined for every
// existing internal call site; see RfiExternalAccessService, the only
// caller that ever passes one.
export interface ExternalActorAttribution {
  recipientEmail: string;
  organizationSlot: string;
}

// Explicit, semantic audit_log write for a named RFI lifecycle event; adds
// to, does not replace, the generic AuditInterceptor coverage every
// mutating RFI route already gets. user_email/user_name are left null
// here (only user_id is known at this layer); the generic interceptor
// entry for the same request carries the full actor identity. Shared by
// RfisService and RfiCommentsService.
export async function writeRfiAudit(
  db: DatabaseService,
  companyId: string,
  projectId: string,
  userId: string,
  rfiId: string,
  resourceLabel: string | null,
  action: string,
  changes: Record<string, unknown> | null,
  metadata: Record<string, unknown> | null = null,
): Promise<void> {
  await db.withTenant(companyId, sql => sql`
    INSERT INTO audit_log (
      company_id, project_id, user_id, action, resource_type, resource_id,
      resource_label, changes, metadata, source
    ) VALUES (
      ${companyId}, ${projectId}, ${userId}, ${action}, 'rfi', ${rfiId},
      ${resourceLabel}, ${changes ? JSON.stringify(changes) : null},
      ${metadata ? JSON.stringify(metadata) : null}, 'api'
    )
  `);
}
