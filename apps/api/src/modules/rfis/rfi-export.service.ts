import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import { StorageService } from '../storage/storage.service';
import { RfisService } from './rfis.service';
import { RfiNoticeLettersService } from './rfi-notice-letters.service';
import { renderRfiPdf } from './rfi-pdf.template';
import { renderNoticeLetterPdf } from './rfi-notice-letter-pdf.template';
import { downloadOptionalAsset } from '../storage/download-optional-asset';
import { mergeAttachmentPdfs, type MergeableAttachment } from '../../common/pdf/attachment-pdf-merge.util';
import { isThumbnailImage, resizeAttachmentThumbnail } from '../../common/pdf/attachment-thumbnail';
import {
  RFI_DISCIPLINE_LABELS, RFI_DOCUMENT_TYPE_LABELS, PROJECT_ORGANIZATION_SLOTS, PROJECT_ORGANIZATION_SLOT_LABELS,
  type Project, type ProjectOrganizationSlot, type RfiDiscipline, type RfiDocumentType,
} from '@engineeringos/types';
import { errorMessage } from '../../common/exceptions/error-message';
import { buildRfiWorkbookBuffer, type RfiExportAssets } from './rfi-xls';

// The rows getPdfData() reads for the PDF and XLS exports. Nullable columns
// are optional, as in the shared types.
interface ExportProjectRow { name: string; code?: string; orgCode?: string; logoStorageKey?: string; stampStorageKey?: string }
interface ExportOrganizationRow { slot: ProjectOrganizationSlot; name?: string; orgRef?: string; logoStorageKey?: string }
interface ExportAttachmentRow {
  id: string; filename: string; kind?: 'query' | 'response';
  documentType?: RfiDocumentType; documentTypeOther?: string; storageKey?: string;
}
interface ExportCommentRow { body: string; organizationSlot?: string; createdAt: string; userName?: string }
interface ExportAuditRow { action: string; userName?: string; occurredAt: string }

/**
 * RFI rendering: the PDF (with merged attachments), the notice-letter PDF
 * and the XLS workbook.
 * Kept apart from RfisService so the CRUD and workflow service does not
 * also carry rendering and image handling.
 */
@Injectable()
export class RfiExportService {
  private readonly logger = new Logger(RfiExportService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly rfis: RfisService,
    private readonly letters: RfiNoticeLettersService,
  ) {}

  // Everything the PDF template needs, joined in one place; the RFI (with
  // the names already joined above) plus the project's stakeholder fields,
  // which the PDF pulls in automatically rather than asking for them again.
  //
  // The 5 named-organization rows and the query/response
  // attachment lists. RfisModule doesn't import ProjectsModule (and doesn't
  // export/need ProjectsService for anything else), so rather than wiring up
  // that whole module import for one read-only SELECT, this queries
  // project_organizations directly; the exact same query
  // ProjectsService.getOrganizations() runs, minus the resolveUrls() call
  // (the PDF needs raw buffers via storage.download(), not presigned URLs;
  // see generatePdf() below). Documented here as the judgment call the
  // ticket asked for.
  async getPdfData(companyId: string, projectId: string, rfiId: string) {
    const rfi = await this.rfis.findOne(companyId, projectId, rfiId);
    // Stakeholder free-text columns (client_name/lead_designer/etc.) and
    // location dropped from this SELECT; the PDF/XLS no longer render a
    // Stakeholders or standalone Project section (neither exists on the
    // live RfiDetailPage), so nothing
    // downstream of this query reads them anymore.
    const [project] = await this.db.withTenant(companyId, sql => sql<ExportProjectRow[]>`
      SELECT name, code, org_code, logo_storage_key, stamp_storage_key
      FROM projects WHERE id = ${projectId} AND company_id = ${companyId}
    `);
    const organizations = await this.db.withTenant(companyId, sql => sql<ExportOrganizationRow[]>`
      SELECT slot, name, org_ref, logo_storage_key
      FROM project_organizations
      WHERE project_id = ${projectId} AND company_id = ${companyId}
      ORDER BY slot
    `);
    // Filename + document type + storage_key: no presigned read URL
    // needed (these aren't clickable links in a static generated document),
    // but storage_key is needed here so generatePdf() can
    // download+embed image-type attachments directly as PDF thumbnails (see
    // rfi-pdf.template.ts's attachmentsBlock()). id is needed so
    // buildExportAssets() can key its returned thumbnails to the exact
    // attachment the browser already has (RfiAttachment.id): filename
    // alone isn't a safe key, two attachments can share a name.
    const attachmentRows = await this.db.withTenant(companyId, sql => sql<ExportAttachmentRow[]>`
      SELECT id, filename, kind, document_type, document_type_other, storage_key
      FROM rfi_attachments
      WHERE rfi_id = ${rfiId} AND company_id = ${companyId}
      ORDER BY uploaded_at ASC
    `);
    // Comments and audit trail: shown live on RfiDetailPage's
    // Communication/Clarifications and Audit Trail sections, but never made
    // it into either export. Same data, same read pattern as
    // getComments()/the audit endpoint, just inlined here for the export.
    const commentRows = await this.db.withTenant(companyId, sql => sql<ExportCommentRow[]>`
      SELECT c.body, c.organization_slot, c.created_at, u.first_name || ' ' || u.last_name AS user_name
      FROM rfi_comments c
      LEFT JOIN users u ON u.id = c.user_id
      WHERE c.rfi_id = ${rfiId} AND c.company_id = ${companyId}
      ORDER BY c.created_at ASC
    `);
    // writeRfiAudit() (the workflow state machine below) only ever sets
    // user_id, not the denormalized user_name/user_email columns the
    // generic AuditInterceptor fills in for other routes; resolve the
    // name via users here rather than showing blank for every RFI-specific
    // event, which would otherwise be most of this list.
    const auditRows = await this.db.withTenant(companyId, sql => sql<ExportAuditRow[]>`
      SELECT a.action, COALESCE(a.user_name, u.first_name || ' ' || u.last_name) AS user_name, a.occurred_at
      FROM audit_log a
      LEFT JOIN users u ON u.id = a.user_id
      WHERE a.resource_type = 'rfi' AND a.resource_id = ${rfiId} AND a.company_id = ${companyId}
      ORDER BY a.occurred_at ASC
    `);
    return { rfi, project, organizations, attachmentRows, commentRows, auditRows };
  }

  async generatePdf(companyId: string, projectId: string, rfiId: string): Promise<{ buffer: Buffer; filename: string }> {
    const { rfi, project, organizations, attachmentRows, commentRows, auditRows } = await this.getPdfData(companyId, projectId, rfiId);
    const discipline = rfi.discipline as RfiDiscipline | undefined;
    const filename = `${rfi.rfiNumber ?? rfiId}.pdf`;

    const { logoBuffer, stampBuffer, orgLogos } = await this.downloadBrandingAssets(project, organizations);

    // Image-type attachments (png/jpg/jpeg/gif/webp) get downloaded +
    // resized to an embeddable thumbnail in parallel with everything else
    // (same Promise.all-per-row convention as the org-logo fetch above);
    // non-image attachments and any image whose download/resize fails just
    // get imageBuffer: undefined, which rfi-pdf.template.ts's
    // attachmentsBlock() falls back to the plain text line for.
        const withImageBuffer = async (a: ExportAttachmentRow) => {
      const filename = a.filename;
      const storageKey = a.storageKey;
      const imageBuffer = storageKey && isThumbnailImage(filename)
        ? await downloadOptionalAsset(this.storage, storageKey, this.logger, resizeAttachmentThumbnail)
        : undefined;
      return {
        filename,
        documentType: a.documentType,
        documentTypeOther: a.documentTypeOther,
        imageBuffer,
      };
    };
    const [queryAttachments, responseAttachments] = await Promise.all([
      Promise.all(attachmentRows.filter((a) => (a.kind ?? 'query') === 'query').map(withImageBuffer)),
      Promise.all(attachmentRows.filter((a) => a.kind === 'response').map(withImageBuffer)),
    ]);

    const comments = commentRows.map((c) => ({
      userName: c.userName,
      organizationSlot: c.organizationSlot,
      body: c.body,
      createdAt: new Date(c.createdAt).toLocaleString('en-GB'),
    }));
    const auditEvents = auditRows.map((a) => ({
      action: a.action,
      userName: a.userName,
      occurredAt: new Date(a.occurredAt).toLocaleString('en-GB'),
    }));

    const summaryBuffer = await renderRfiPdf({
      logoBuffer,
      stampBuffer,
      organizations: orgLogos,
      comments,
      auditEvents,
      assignedToName: rfi.assignedToName,
      dueDate: rfi.dueDate ? new Date(rfi.dueDate).toLocaleDateString('en-GB') : undefined,
      costImpactLevel: rfi.costImpactLevel,
      costImpactAmount: rfi.costImpactAmount != null ? Number(rfi.costImpactAmount) : undefined,
      costImpactCurrency: rfi.costImpactCurrency,
      costImpactDescription: rfi.costImpactDescription,
      timeImpactLevel: rfi.timeImpactLevel,
      timeImpactDays: rfi.timeImpactDays != null ? Number(rfi.timeImpactDays) : undefined,
      timeImpactDescription: rfi.timeImpactDescription,
      // Only rendered by the template if set; an unsubmitted/legacy RFI
      // has no query_stamp/answer_stamp yet. "Uploaded By"/"date-time" mirror
      // exactly what RfiDetailPage's own StampPanel already shows on screen
      // for these two stamps (createdByName/updatedAt for the query stamp;
      // there's no dedicated "submitted at" column, and submit() is the only
      // thing that touches updated_at at that point; answeredByName/answeredAt
      // for the answer stamp) so the PDF and the live page never disagree.
      queryStamp: rfi.queryStamp
        ? { uploadedBy: rfi.createdByName, dateTime: new Date(rfi.updatedAt).toLocaleString('en-GB'), stamp: rfi.queryStamp }
        : undefined,
      answerStamp: rfi.answerStamp
        ? { uploadedBy: rfi.answeredByName, dateTime: rfi.answeredAt ? new Date(rfi.answeredAt).toLocaleString('en-GB') : undefined, stamp: rfi.answerStamp }
        : undefined,
      queryAttachments,
      responseAttachments,
      rfiNumber: rfi.rfiNumber ?? rfi.id,
      status: rfi.status,
      priority: rfi.priority,
      subject: rfi.subject,
      question: rfi.question,
      answer: rfi.answer,
      disciplineLabel: discipline ? RFI_DISCIPLINE_LABELS[discipline] : '—',
      disciplineOther: rfi.disciplineOther,
      projectName: (project?.name) ?? '—',
      projectCode: project?.code,
      createdByName: rfi.createdByName,
      createdAt: new Date(rfi.createdAt).toLocaleDateString('en-GB'),
      answeredByName: rfi.answeredByName,
      answeredAt: rfi.answeredAt ? new Date(rfi.answeredAt).toLocaleDateString('en-GB') : undefined,
    });

    // Appends the real, full content of every query/response attachment as
    // additional pages after the react-pdf summary; the summary's own
    // attachment list (plain text lines + small in-summary image
    // thumbnails, both rendered above via renderRfiPdf()) is left entirely
    // untouched; this is a separate appendix, not a replacement. Query rows
    // first, then response rows, same order the summary's own attachment
    // lists render in. The merge mechanics themselves (divider pages, per-
    // attachment failure isolation, the pdf-lib byteOffset workaround) live
    // in the shared attachment-pdf-merge util; QAQC's PDF export is the
    // second caller of the exact same function.
    const queryRows = attachmentRows.filter((a) => (a.kind ?? 'query') === 'query');
    const responseRows = attachmentRows.filter((a) => a.kind === 'response');
    const mergeableAttachments: MergeableAttachment[] = [...queryRows, ...responseRows].map((row) => ({
      filename: row.filename,
      storageKey: row.storageKey,
      typeLabel: this.attachmentTypeLabel(row),
    }));
    const buffer = await mergeAttachmentPdfs(summaryBuffer, mergeableAttachments, this.storage);

    return { buffer, filename };
  }


  // Same label format as rfi-pdf.template.ts's own attachmentLabel() (kept
  // as a separate copy rather than exported/shared; the template's
  // version formats a full "• filename (type)" line for react-pdf, this one
  // only needs the "(type)" fragment for the divider page).
  private attachmentTypeLabel({ documentType, documentTypeOther }: Pick<ExportAttachmentRow, 'documentType' | 'documentTypeOther'>): string {
    const typeLabel = documentType ? RFI_DOCUMENT_TYPE_LABELS[documentType] : 'Other';
    const otherSuffix = documentType === 'other' && documentTypeOther ? ` — ${documentTypeOther}` : '';
    return `${typeLabel}${otherSuffix}`;
  }



  // PNG/JPEG magic-byte sniff: the only two types the org-logo/project-
  // logo/stamp upload flows accept (see ManageMembersModal's/OrganizationSlotRow's
  // <input accept="image/jpeg,image/png">), so no need for anything fancier.
  // Defaults to JPEG when the signature doesn't match PNG.
  private detectImageMimeType(buffer: Buffer): string {
    const isPng = buffer.length >= 8
      && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47
      && buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a;
    return isPng ? 'image/png' : 'image/jpeg';
  }

  private toImageAsset(buffer?: Buffer): { base64: string; mimeType: string } | undefined {
    if (!buffer) return undefined;
    return { base64: buffer.toString('base64'), mimeType: this.detectImageMimeType(buffer) };
  }

  // The project logo and stamp plus one logo per organization slot, shared
  // by the PDF and the XLS export. Downloaded straight to Buffers (no
  // presigned-URL expiry race); each is optional, so a project with nothing
  // set still exports cleanly. Always all five slots, matching
  // RfiDetailPage's OrganizationSlotRow, which shows an unconfigured slot as
  // a "No logo" placeholder rather than dropping it.
  private async downloadBrandingAssets(project: ExportProjectRow | undefined, organizations: ExportOrganizationRow[]) {
    const [logoBuffer, stampBuffer] = await Promise.all([
      project?.logoStorageKey ? downloadOptionalAsset(this.storage, project.logoStorageKey, this.logger) : undefined,
      project?.stampStorageKey ? downloadOptionalAsset(this.storage, project.stampStorageKey, this.logger) : undefined,
    ]);
    const orgsBySlot = new Map(organizations.map(o => [o.slot, o]));
    const orgLogos = await Promise.all(
      PROJECT_ORGANIZATION_SLOTS.map(async (slot) => {
        const org = orgsBySlot.get(slot);
        const key = org?.logoStorageKey;
        return {
          slot,
          label: (org?.name) || PROJECT_ORGANIZATION_SLOT_LABELS[slot],
          buffer: key ? await downloadOptionalAsset(this.storage, key, this.logger) : undefined,
        };
      }),
    );
    return { logoBuffer, stampBuffer, orgLogos };
  }

  // Project logo/stamp, the organization logos and image-attachment
  // thumbnails, base64-encoded, for the XLS export.
  private async buildExportAssets({ project, organizations, attachmentRows }: Awaited<ReturnType<RfiExportService['getPdfData']>>): Promise<RfiExportAssets> {
    const { logoBuffer, stampBuffer, orgLogos } = await this.downloadBrandingAssets(project, organizations);
    const orgAssets = orgLogos.map(({ slot, buffer }) => {
      const asset = this.toImageAsset(buffer);
      return { slot, base64: asset?.base64, mimeType: asset?.mimeType };
    });

    // Same small-thumbnail treatment generatePdf() gives image-type query/
    // response attachments (see withImageBuffer() there): reuses the
    // exact same isImageFilename()/resizeAttachmentImage() pair, just keyed
    // by attachment id instead of embedded directly into a PDF page. Only
    // image-type rows are worth the round trip; non-image attachments (pdf/
    // doc/xls/zip) have no thumbnail and are listed as plain text.
    const imageAttachmentRows = attachmentRows
      .filter((a): a is ExportAttachmentRow & { storageKey: string } => Boolean(a.storageKey) && isThumbnailImage(a.filename));
    const attachmentAssets = await Promise.all(
      imageAttachmentRows.map(async (a) => {
        const storageKey = a.storageKey;
        const buffer = await downloadOptionalAsset(this.storage, storageKey, this.logger, resizeAttachmentThumbnail);
        const asset = this.toImageAsset(buffer);
        return { id: a.id, base64: asset?.base64, mimeType: asset?.mimeType };
      }),
    );

    return {
      logo: this.toImageAsset(logoBuffer),
      stamp: this.toImageAsset(stampBuffer),
      organizations: orgAssets,
      attachments: attachmentAssets,
    };
  }

  async generateXls(companyId: string, projectId: string, rfiId: string): Promise<{ buffer: Buffer; filename: string; warnings: string[] }> {
    const data = await this.getPdfData(companyId, projectId, rfiId);
    const { rfi, project, organizations, attachmentRows, commentRows, auditRows } = data;
    const assets = await this.buildExportAssets(data).catch((err: unknown) => {
      this.logger.warn(`RFI ${rfiId} XLS images could not be loaded: ${errorMessage(err)}`);
      return undefined;
    });
    const dateTime = (v: unknown) => new Date(v as string).toLocaleString('en-GB');
    const attachments = (kind: 'query' | 'response') => attachmentRows
      .filter((a) => (a.kind ?? 'query') === kind)
      .map((a) => ({
        id: a.id, filename: a.filename,
        documentType: a.documentType, documentTypeOther: a.documentTypeOther,
      }));
    const { buffer, warnings } = await buildRfiWorkbookBuffer(rfi, project as Partial<Project> | undefined, {
      assets,
      organizations: organizations
        .filter((o) => o.name || o.logoStorageKey)
        .map((o) => ({ slot: o.slot, name: o.name, orgRef: o.orgRef, hasLogo: Boolean(o.logoStorageKey) })),
      queryStamp: rfi.queryStamp
        ? { uploadedBy: rfi.createdByName, dateTime: dateTime(rfi.updatedAt), stamp: rfi.queryStamp }
        : undefined,
      answerStamp: rfi.answerStamp
        ? { uploadedBy: rfi.answeredByName, dateTime: rfi.answeredAt ? dateTime(rfi.answeredAt) : undefined, stamp: rfi.answerStamp }
        : undefined,
      queryAttachments: attachments('query'),
      responseAttachments: attachments('response'),
      comments: commentRows.map((c) => ({
        userName: c.userName, organizationSlot: c.organizationSlot,
        body: c.body, createdAt: dateTime(c.createdAt),
      })),
      auditEvents: auditRows.map((a) => ({
        action: a.action, userName: a.userName, occurredAt: dateTime(a.occurredAt),
      })),
    });
    return { buffer, filename: `${rfi.rfiNumber ?? rfiId}.xlsx`, warnings };
  }

  // Much simpler than generatePdf() above; a notice letter has no
  // attachments of its own, so this is a single branded-letterhead render
  // with no attachment-merging step.
  async generateNoticeLetterPdf(companyId: string, projectId: string, rfiId: string): Promise<{ buffer: Buffer; filename: string }> {
    const letter = await this.letters.getNoticeLetter(companyId, projectId, rfiId);
    if (!letter) throw new NotFoundException(`No notice letter exists yet for RFI ${rfiId}.`);

    const rfi = await this.rfis.findOne(companyId, projectId, rfiId);
    const [project] = await this.db.withTenant(companyId, sql => sql`
      SELECT name, code, logo_storage_key FROM projects WHERE id = ${projectId} AND company_id = ${companyId}
    `);

    // Never blocks on missing branding: same
    // downloadOptionalAsset(this.storage, key, this.logger) convention as
    // generatePdf() above.
    const logoBuffer = project?.logoStorageKey
      ? await downloadOptionalAsset(this.storage, project.logoStorageKey, this.logger)
      : undefined;

    const buffer = await renderNoticeLetterPdf({
      projectName: (project?.name) ?? '—',
      projectCode: project?.code,
      logoBuffer,
      body: letter.body as string,
    });

    const filename = `${rfi.rfiNumber ?? rfiId}-notice-letter.pdf`;
    return { buffer, filename };
  }
}
