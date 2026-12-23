import { createElement as h } from 'react';
import { PDF_STYLES } from '../../common/pdf/pdf-styles';
import type { QaqcRecordType } from '@engineeringos/types';
import { INK_MUTED, SECTION_FILL, SIGNAL, BLUEPRINT, OK, registerBrandFonts } from '../../common/pdf/brand';

// @react-pdf/renderer is ESM-only; this API compiles to CommonJS, so it is
// loaded via dynamic import() inside renderQaqcPdf(): same convention as
// rfi-pdf.template.ts, so qaqc.service.ts/qaqc.controller.ts stay free of
// PDF-library specifics.

// Brand colors and font registration: see common/pdf/brand.ts, the single
// source of truth every PDF template in this app shares.

const RECORD_TYPE_TITLE: Record<QaqcRecordType, string> = {
  ncr: 'NON-CONFORMANCE REPORT',
  sor: 'SITE OBSERVATION REPORT',
  wir: 'WORK INSPECTION REQUEST',
  mir: 'MATERIAL INSPECTION REQUEST',
};

const STATUS_COLOR: Record<string, string> = {
  open: SIGNAL,
  pending_confirmation: BLUEPRINT,
  closed: OK,
  reopened: SIGNAL,
};

const STATUS_DISPLAY: Record<string, string> = {
  open: 'OPEN',
  pending_confirmation: 'PENDING CONFIRMATION',
  closed: 'CLOSED',
  reopened: 'REOPENED',
};

export interface QaqcPdfData {
  recordNumber: string;
  recordType: QaqcRecordType;
  status: string;
  priority: string;
  subject: string;
  description: string;
  response?: string;
  disciplineLabel: string;
  disciplineOther?: string;
  projectName: string;
  projectCode?: string;
  issuedByName?: string;
  createdAt: string;
  assignedToName?: string;
  dueDate?: string;
  respondedByName?: string;
  respondedAt?: string;
  confirmedByName?: string;
  confirmedAt?: string;
  confirmationComment?: string;
}

export async function renderQaqcPdf(data: QaqcPdfData): Promise<Buffer> {
  const { Document, Page, View, Text, StyleSheet, Font, renderToBuffer } = await import('@react-pdf/renderer');
  registerBrandFonts(Font);

  const styles = StyleSheet.create({
    page: PDF_STYLES.page,
    headerRow: PDF_STYLES.recordHeaderRow,
    projectEyebrow: PDF_STYLES.projectEyebrow,
    title: PDF_STYLES.recordTitle,
    recordNumber: { fontSize: 12, fontFamily: 'Outfit', fontWeight: 700, color: SIGNAL, marginTop: 3, letterSpacing: 0.2 },
    badge: { fontSize: 8, fontFamily: 'Outfit', fontWeight: 700, padding: '3 8', borderRadius: 2, backgroundColor: SECTION_FILL, textTransform: 'uppercase', letterSpacing: 0.4 },
    section: PDF_STYLES.section,
    sectionTitle: PDF_STYLES.sectionTitle,
    row: PDF_STYLES.row,
    col: PDF_STYLES.col,
    label: PDF_STYLES.label,
    value: PDF_STYLES.value,
    bodyText: PDF_STYLES.bodyText,
    footerRow: PDF_STYLES.footerRow,
    footerCol: PDF_STYLES.footerCol,
    footerLabel: { fontSize: 8, color: INK_MUTED, marginBottom: 2 },
    footerValue: { fontSize: 9, fontFamily: 'Outfit', fontWeight: 600 },
  });

  const field = (label: string, value?: string) =>
    h(View, { style: styles.col, key: label },
      h(Text, { style: styles.label }, label),
      h(Text, { style: styles.value }, value || '—'),
    );

  const disciplineDisplay = data.disciplineOther
    ? `${data.disciplineLabel} — ${data.disciplineOther}`
    : data.disciplineLabel;

  const projectEyebrowText = data.projectCode ? `${data.projectName} · ${data.projectCode}` : data.projectName;

  return renderToBuffer(
    h(Document, { title: data.recordNumber },
      h(Page, { size: 'A4', style: styles.page },
        h(View, { style: styles.headerRow },
          h(View, null,
            h(Text, { style: styles.projectEyebrow }, projectEyebrowText),
            h(Text, { style: styles.title }, RECORD_TYPE_TITLE[data.recordType]),
            h(Text, { style: styles.recordNumber }, data.recordNumber),
          ),
          h(Text, { style: [styles.badge, { color: STATUS_COLOR[data.status] ?? INK_MUTED }] }, STATUS_DISPLAY[data.status] ?? data.status.toUpperCase()),
        ),

        h(View, { style: styles.section },
          h(Text, { style: styles.sectionTitle }, 'Details'),
          h(View, { style: styles.row },
            field('Subject', data.subject),
          ),
          h(View, { style: styles.row },
            field('Discipline', disciplineDisplay),
            field('Priority', data.priority.charAt(0).toUpperCase() + data.priority.slice(1)),
          ),
          h(View, { style: styles.row },
            field('Assigned To', data.assignedToName),
            field('Due Date', data.dueDate),
          ),
        ),

        h(View, { style: styles.section },
          h(Text, { style: styles.sectionTitle }, 'Description'),
          h(Text, { style: styles.bodyText }, data.description),
        ),

        data.response
          ? h(View, { style: styles.section },
              h(Text, { style: styles.sectionTitle }, 'Response'),
              h(Text, { style: styles.bodyText }, data.response),
            )
          : null,

        data.confirmationComment
          ? h(View, { style: styles.section },
              h(Text, { style: styles.sectionTitle }, data.status === 'reopened' ? 'QAQC Rejection Comment' : 'QAQC Confirmation Comment'),
              h(Text, { style: styles.bodyText }, data.confirmationComment),
            )
          : null,

        h(View, { style: styles.footerRow },
          h(View, { style: styles.footerCol },
            h(Text, { style: styles.footerLabel }, 'Raised By'),
            h(Text, { style: styles.footerValue }, `${data.issuedByName || '—'}  ·  ${data.createdAt}`),
          ),
          data.respondedByName
            ? h(View, { style: styles.footerCol },
                h(Text, { style: styles.footerLabel }, 'Responded By'),
                h(Text, { style: styles.footerValue }, `${data.respondedByName}  ·  ${data.respondedAt || '—'}`),
              )
            : null,
          data.confirmedByName
            ? h(View, { style: styles.footerCol },
                h(Text, { style: styles.footerLabel }, 'Confirmed By'),
                h(Text, { style: styles.footerValue }, `${data.confirmedByName}  ·  ${data.confirmedAt || '—'}`),
              )
            : null,
        ),
      ),
    ),
  );
}
