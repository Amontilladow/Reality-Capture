import type postgres from 'postgres';

/**
 * A photo uploaded on an issue or a QA/QC record is evidence, not part of the Reality Capture library. The current
 * website says so when it uploads (`origin`). An older website, or a tab left open across a release, does not, so the
 * upload is also recognised at the moment it is linked: the linker's own capture, registered within the last few
 * minutes, carrying what those forms send. Anything else (a library or site photo attached later) is left alone.
 */
export async function markIssueEvidence(sql: postgres.TransactionSql, companyId: string, captureId: string, userId: string) {
  // The issue form titles its photos "Evidence: <issue title>". An existing capture can also be picked on an issue.
  await sql`
    UPDATE captures SET origin = 'issue_evidence'
     WHERE id = ${captureId} AND company_id = ${companyId} AND captured_by = ${userId}
       AND origin = 'site' AND created_at > NOW() - INTERVAL '5 minutes'
       AND title LIKE 'Evidence: %'
  `;
}

export async function markQaqcEvidence(sql: postgres.TransactionSql, companyId: string, captureId: string, userId: string) {
  // QA/QC links are only ever made by uploading: the form titles the photo, the record page sends no title or location.
  await sql`
    UPDATE captures SET origin = 'qaqc_evidence'
     WHERE id = ${captureId} AND company_id = ${companyId} AND captured_by = ${userId}
       AND origin = 'site' AND created_at > NOW() - INTERVAL '5 minutes'
       AND (title LIKE 'Evidence: %' OR (COALESCE(title, '') = '' AND location_id IS NULL))
  `;
}
