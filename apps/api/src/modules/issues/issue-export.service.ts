import { Injectable, Logger } from '@nestjs/common';
import JSZip from 'jszip';
import { DatabaseService } from '../../database/database.service';
import { StorageService } from '../storage/storage.service';
import { IssuesService } from './issues.service';
import {
  ISSUE_TYPE_LABELS, ISSUE_DISCIPLINE_LABELS, ISSUE_CATEGORY_LABELS,
} from '@engineeringos/types';
import { renderIssuePdf } from './issue-pdf.template';
import { buildIssueWorkbookBuffer, type IssueXlsData } from './issue-xls';
import { downloadOptionalAsset } from '../storage/download-optional-asset';
import { mergeAttachmentPdfs, type MergeableAttachment } from '../../common/pdf/attachment-pdf-merge.util';
import { isThumbnailImage, resizeAttachmentThumbnail } from '../../common/pdf/attachment-thumbnail';
import { fileExtensionOf } from '@engineeringos/types';

/**
 * Issue exports: one shared data-gathering step and two renderers (PDF and
 * XLS), single and bulk. Kept apart from IssuesService so the CRUD and
 * workflow service does not also carry rendering and image processing.
 */
// The rows getExportData() reads beside the issue itself. Nullable columns
// are optional, as in the shared types.
interface ExportActivityRow {
  activityType: string; content?: string; fromValue?: string; toValue?: string;
  attachmentName?: string; attachmentUrl?: string; performedByName?: string; createdAt: string;
}
interface ExportProjectRow { name: string; code?: string }
interface ExportPinCaptureRow { id: string; title?: string; captureType: string; originalKey: string; thumbKey?: string }
/** An attachment as the PDF/XLS see it: an uploaded file, or a pin photo's rendition. */
interface ExportAttachment { attachmentName: string; attachmentUrl?: string }
// addAttachment() always writes the name and the storage key together.
type AttachmentActivity = ExportActivityRow & { attachmentName: string; attachmentUrl: string };

@Injectable()
export class IssueExportService {
  private readonly logger = new Logger(IssueExportService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly issues: IssuesService,
  ) {}

  // ══════════════════════════════════════════════════════════════════════
  // Export: PDF/XLS, shared data-gathering + two renderers
  // ══════════════════════════════════════════════════════════════════════

  // Single shared query, used by both generatePdf() and generateXls();
  // per the ticket's own decision, one server-side pipeline rather than
  // mirroring RFI's PDF/XLS split. Unlike RFI (separate rfi_comments/
  // rfi_attachments tables), everything here (comments, attachments,
  // status changes) lives unified in issue_activities (see
  // getActivities()); the export splits that single feed three ways.
  private async getExportData(companyId: string, projectId: string, issueId: string) {
    const issue = await this.issues.findOne(companyId, projectId, issueId);
    const activities = await this.db.withTenant(companyId, sql => sql<ExportActivityRow[]>`
      SELECT a.*, u.first_name || ' ' || u.last_name AS performed_by_name
      FROM issue_activities a
      JOIN users u ON u.id = a.performed_by
      WHERE a.issue_id = ${issueId} AND a.company_id = ${companyId}
      ORDER BY a.created_at ASC
    `);
    const [project] = await this.db.withTenant(companyId, sql => sql<ExportProjectRow[]>`
      SELECT name, code FROM projects WHERE id = ${projectId} AND company_id = ${companyId}
    `);
    // Photos/videos belonging to the pin (locations row) this issue was
    // raised from, if any; captures.location_id = issue.locationId is
    // the same relationship PinPanel.tsx's own "History" grid already
    // reads from (listCaptures({ locationId })), not a new concept.
    const pinCaptures = issue.locationId
      ? await this.db.withTenant(companyId, sql => sql<ExportPinCaptureRow[]>`
          SELECT c.id, c.title, c.capture_type, c.original_key,
            (SELECT cr.storage_key FROM capture_renditions cr
             WHERE cr.capture_id = c.id AND cr.rendition_type = 'thumbnail_lg' LIMIT 1) AS thumb_key
          FROM captures c
          WHERE c.location_id = ${issue.locationId ?? null} AND c.company_id = ${companyId} AND c.status = 'ready'
          ORDER BY c.captured_at ASC
        `)
      : [];
    return { issue, activities, project, pinCaptures };
  }

  // Mirrors CaptureGrid.tsx's TYPE_LABEL exactly; display-only, kept as
  // its own copy for the same reason the discipline/category/type label
  // maps above are (no shared package export, and duplicating three
  // literals isn't worth a cross-module import for it).
  private static readonly CAPTURE_TYPE_LABELS: Record<string, string> = {
    photo_360: '360° Photo', photo_standard: 'Photo', video: 'Video',
  };

  // Mirrors IssueDetail.tsx's own activityLabel() exactly, for the export's
  // Activity Log section; kept as a separate copy since one lives in
  // apps/web and the other here, same split as richTextToPlain() between
  // rfi-pdf.template.ts and rfi-xls.ts.
  private activityActionLabel(activityType: string, fromValue?: string, toValue?: string): string {
    if (activityType === 'status_change') return `changed status: ${fromValue ?? '?'} → ${toValue ?? '?'}`;
    if (activityType === 'status_force') return `force-changed status: ${fromValue ?? '?'} → ${toValue ?? '?'}`;
    if (activityType === 'capture_added') return 'attached a photo';
    if (activityType === 'assigned') return 'reassigned the issue';
    if (activityType === 'closed') return 'closed the issue';
    if (activityType === 'forward') return 'forwarded the issue';
    if (activityType === 'reopened') return 'reopened the issue';
    if (activityType === 'auto_warning') return 'sent an automatic deadline warning';
    if (activityType === 'manual_warning') return 'sent a manual warning';
    if (activityType === 'reminder') return 'sent a reminder';
    return 'commented';
  }

  // A plain comment (activity_type='comment', no attachment) vs. an
  // attachment (attachment_url set, regardless of activity_type; see
  // addAttachment()'s own comment: it always inserts as 'comment') vs.
  // everything else (status changes, forwards, reminders, etc.);
  // three-way split shared by both generatePdf() and generateXls().
  private splitActivitiesForExport(activities: ExportActivityRow[]) {
    const comments = activities.filter((a) => a.activityType === 'comment' && !a.attachmentUrl);
    const attachments = activities.filter((a): a is AttachmentActivity => Boolean(a.attachmentUrl));
    const statusEvents = activities.filter((a) => !(a.activityType === 'comment' && !a.attachmentUrl) && !a.attachmentUrl);
    return { comments, attachments, statusEvents };
  }

  // Turns a pinCaptures row (see getExportData()) into the {attachmentName,
  // attachmentUrl} shape the PDF appendix (mergeAttachmentPdfs)
  // already takes, so pin photos merge into the PDF appendix through the
  // exact same tested code path as a regular attachment; not a parallel
  // implementation. Prefers the thumbnail_lg rendition (a real, always-
  // present-once-processed .jpg, cheap to download) over the original file
  // (could be a multi-MB raw upload, and for a 360 photo isn't flat).
  // Videos have no static rendition at all; attachmentUrl stays
  // undefined, so the appendix skips them
  // and the summary's own text line is their only representation.
  private pinPhotoAttachmentRow(capture: ExportPinCaptureRow): ExportAttachment {
    const typeLabel = IssueExportService.CAPTURE_TYPE_LABELS[capture.captureType] ?? capture.captureType;
    const label = `${capture.title || 'Untitled'} (${typeLabel})`;
    const key = capture.captureType === 'video' ? undefined : (capture.thumbKey ?? capture.originalKey);
    return { attachmentName: label, attachmentUrl: key };
  }

  async generatePdf(companyId: string, projectId: string, issueId: string): Promise<{ buffer: Buffer; filename: string }> {
    const { issue, activities, project, pinCaptures } = await this.getExportData(companyId, projectId, issueId);
    const { comments, attachments, statusEvents } = this.splitActivitiesForExport(activities);
    const filename = `${issue.issueNumber ?? issueId}.pdf`;

    const attachmentsWithImage = await Promise.all(attachments.map(async (a) => {
      const filename = a.attachmentName;
      const storageKey = a.attachmentUrl;
      const imageBuffer = isThumbnailImage(filename)
        ? await downloadOptionalAsset(this.storage, storageKey, this.logger, resizeAttachmentThumbnail)
        : undefined;
      return { filename, imageBuffer };
    }));

    const pinPhotoRows = pinCaptures.map((c) => this.pinPhotoAttachmentRow(c));
    const pinPhotosWithImage = await Promise.all(pinPhotoRows.map(async (row) => {
      const filename = row.attachmentName;
      const storageKey = row.attachmentUrl;
      const imageBuffer = storageKey
        ? await downloadOptionalAsset(this.storage, storageKey, this.logger, resizeAttachmentThumbnail)
        : undefined;
      return { filename, imageBuffer };
    }));

    const summaryBuffer = await renderIssuePdf({
      issueNumber: issue.issueNumber ?? issue.id,
      title: issue.title,
      status: issue.status,
      priority: issue.priority,
      issueTypeLabel: ISSUE_TYPE_LABELS[issue.issueType] ?? issue.issueType,
      disciplineLabel: issue.discipline ? ISSUE_DISCIPLINE_LABELS[issue.discipline] : undefined,
      categoryLabel: issue.category ? ISSUE_CATEGORY_LABELS[issue.category] : undefined,
      description: issue.description,
      createdByName: issue.createdByName,
      createdAt: new Date(issue.createdAt).toLocaleDateString('en-GB'),
      assignedToName: issue.assignedToName,
      deadline: issue.deadline ? new Date(issue.deadline).toLocaleDateString('en-GB') : undefined,
      locationName: issue.locationName ?? issue.buildingName,
      closedAt: issue.closedAt ? new Date(issue.closedAt).toLocaleString('en-GB') : undefined,
      attachments: attachmentsWithImage,
      pinPhotos: pinPhotosWithImage,
      comments: comments.map((c) => ({
        userName: c.performedByName,
        body: c.content ?? '',
        createdAt: new Date(c.createdAt).toLocaleString('en-GB'),
      })),
      statusEvents: statusEvents.map((a) => ({
        action: this.activityActionLabel(a.activityType, a.fromValue, a.toValue),
        userName: a.performedByName,
        occurredAt: new Date(a.createdAt).toLocaleString('en-GB'),
      })),
      projectName: project?.name ?? '—',
      projectCode: project?.code,
    });

    // The file type comes from the storage key: a pin photo's name is a label
    // ("Crack near entrance (Photo)") with no extension, while its key (a
    // rendition) always ends .jpg; for uploads the two always match.
    const appendix: MergeableAttachment[] = [...attachments, ...pinPhotoRows].map((row) => {
      const storageKey = row.attachmentUrl;
      return { filename: row.attachmentName, storageKey, extension: fileExtensionOf(storageKey) };
    });
    const buffer = await mergeAttachmentPdfs(summaryBuffer, appendix, this.storage);
    return { buffer, filename };
  }

  // Factored out of generateXls() so generateBulkXls() (below) can gather
  // each selected issue's data and add it as its own sheet on one shared
  // workbook, rather than needing N separate un-combinable workbooks;
  // exceljs has no supported way to merge sheets across workbooks after
  // the fact, so sharing this step is the only way to avoid re-deriving
  // the same field-mapping logic twice.
  private async buildXlsDataForIssue(companyId: string, projectId: string, issueId: string): Promise<IssueXlsData> {
    const { issue, activities, project, pinCaptures } = await this.getExportData(companyId, projectId, issueId);
    const { comments, attachments, statusEvents } = this.splitActivitiesForExport(activities);

    const attachmentsWithImage = await Promise.all(attachments.map(async (a) => {
      const filename = a.attachmentName;
      const storageKey = a.attachmentUrl;
      if (!isThumbnailImage(filename)) return { filename };
      const imageBuffer = await downloadOptionalAsset(this.storage, storageKey, this.logger, resizeAttachmentThumbnail);
      // resizeAttachmentThumbnail always re-encodes to JPEG, whatever the upload was.
      return { filename, imageBuffer, imageExtension: 'jpeg' as const };
    }));

    // Renditions are always .jpg (image-processing.processor.ts always
    // encodes them via sharp's .jpeg()): no need for the label-based
    // getFileExtension()/isImageFilename() detection attachments use above,
    // since a pin photo's label has no real extension at all.
    const pinPhotosWithImage = await Promise.all(pinCaptures.map(async (c) => {
      const row = this.pinPhotoAttachmentRow(c);
      const filename = row.attachmentName;
      const storageKey = row.attachmentUrl;
      if (!storageKey) return { filename };
      const imageBuffer = await downloadOptionalAsset(this.storage, storageKey, this.logger, resizeAttachmentThumbnail);
      return { filename, imageBuffer, imageExtension: 'jpeg' as const };
    }));

    return {
      issueNumber: issue.issueNumber ?? issue.id,
      title: issue.title,
      status: issue.status,
      priority: issue.priority,
      issueTypeLabel: ISSUE_TYPE_LABELS[issue.issueType] ?? issue.issueType,
      disciplineLabel: issue.discipline ? ISSUE_DISCIPLINE_LABELS[issue.discipline] : undefined,
      categoryLabel: issue.category ? ISSUE_CATEGORY_LABELS[issue.category] : undefined,
      description: issue.description,
      createdByName: issue.createdByName,
      createdAt: new Date(issue.createdAt).toLocaleDateString('en-GB'),
      assignedToName: issue.assignedToName,
      deadline: issue.deadline ? new Date(issue.deadline).toLocaleDateString('en-GB') : undefined,
      locationName: issue.locationName ?? issue.buildingName,
      closedAt: issue.closedAt ? new Date(issue.closedAt).toLocaleString('en-GB') : undefined,
      attachments: attachmentsWithImage,
      pinPhotos: pinPhotosWithImage,
      comments: comments.map((c) => ({
        userName: c.performedByName,
        body: c.content ?? '',
        createdAt: new Date(c.createdAt).toLocaleString('en-GB'),
      })),
      activityEvents: statusEvents.map((a) => ({
        action: this.activityActionLabel(a.activityType, a.fromValue, a.toValue),
        userName: a.performedByName,
        occurredAt: new Date(a.createdAt).toLocaleString('en-GB'),
      })),
      projectName: project?.name ?? '—',
      projectCode: project?.code,
    };
  }

  async generateXls(companyId: string, projectId: string, issueId: string): Promise<{ buffer: Buffer; filename: string }> {
    const data = await this.buildXlsDataForIssue(companyId, projectId, issueId);
    const buffer = await buildIssueWorkbookBuffer(data);
    return { buffer: Buffer.from(buffer), filename: `${data.issueNumber}.xlsx` };
  }

  // ── Bulk export; mirrors bulkClose()'s selection model (a list of
  // issue ids from the list page's checkboxes).
  //
  // Both PDF and XLS ship as a ZIP containing each selected issue's own
  // export as its own separate file; deliberately NOT one merged PDF /
  // one multi-sheet workbook (an earlier version did that for both; per
  // explicit feedback, a bulk export of otherwise-independent documents
  // reads better as separate, individually-shareable files than as one
  // combined one, the same way downloading multiple invoices/photos from
  // most apps gives you a zip). Reuses generatePdf() / buildIssueWorkbookBuffer()
  // wholesale, unchanged, per issue.
  async generateBulkPdf(companyId: string, projectId: string, issueIds: string[]): Promise<{ buffer: Buffer; filename: string }> {
    const zip = new JSZip();
    const usedNames = new Set<string>();
    for (const issueId of issueIds) {
      const { buffer, filename } = await this.generatePdf(companyId, projectId, issueId);
      zip.file(this.uniqueZipEntryName(filename, usedNames), buffer);
    }
    const bytes = await zip.generateAsync({ type: 'nodebuffer' });
    return { buffer: bytes, filename: `issues-export-${new Date().toISOString().slice(0, 10)}.zip` };
  }

  // Same "separate files in a zip" treatment as generateBulkPdf() above,
  // per the same feedback; each selected issue gets its own .xlsx
  // (reusing buildIssueWorkbookBuffer() wholesale, unchanged) rather than
  // being folded into one multi-sheet workbook.
  async generateBulkXls(companyId: string, projectId: string, issueIds: string[]): Promise<{ buffer: Buffer; filename: string }> {
    const zip = new JSZip();
    const usedNames = new Set<string>();
    for (const issueId of issueIds) {
      const data = await this.buildXlsDataForIssue(companyId, projectId, issueId);
      const buffer = await buildIssueWorkbookBuffer(data);
      zip.file(this.uniqueZipEntryName(`${data.issueNumber}.xlsx`, usedNames), buffer);
    }
    const bytes = await zip.generateAsync({ type: 'nodebuffer' });
    return { buffer: bytes, filename: `issues-export-${new Date().toISOString().slice(0, 10)}.zip` };
  }

  // Shared by generateBulkPdf()/generateBulkXls() above; ensures two
  // selected issues sharing an issue_number don't silently overwrite one
  // another as the same zip entry.
  private uniqueZipEntryName(filename: string, used: Set<string>): string {
    if (!used.has(filename)) {
      used.add(filename);
      return filename;
    }
    const dot = filename.lastIndexOf('.');
    const base = dot === -1 ? filename : filename.slice(0, dot);
    const ext = dot === -1 ? '' : filename.slice(dot);
    let i = 2;
    let candidate = `${base} (${i})${ext}`;
    while (used.has(candidate)) {
      i++;
      candidate = `${base} (${i})${ext}`;
    }
    used.add(candidate);
    return candidate;
  }
}
