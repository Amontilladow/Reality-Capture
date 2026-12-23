import { BLUEPRINT, BORDER, INK, INK_MUTED, SECTION_FILL, SIGNAL } from './brand';

// Styles that the generated PDFs (issues, RFIs, QA/QC, risk, reports, progress
// reports) all share, so a change to the common look is made once. Each
// template still defines its own document-specific styles beside these.
export const PDF_STYLES = {
  page: { padding: 32, fontSize: 9, fontFamily: 'Outfit', color: INK },
  projectEyebrow: { fontSize: 7.5, fontFamily: 'Outfit', fontWeight: 600, color: INK_MUTED, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 2 },
  recordHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12, paddingBottom: 10, borderBottom: `2 solid ${SIGNAL}` },
  reportHeaderRow: { marginBottom: 14, paddingBottom: 10, borderBottom: `2 solid ${SIGNAL}` },
  recordTitle: { fontSize: 15, fontFamily: 'Outfit', fontWeight: 700, letterSpacing: 0.3 },
  generatedAt: { fontSize: 8, color: INK_MUTED, marginTop: 3 },
  section: { border: `1 solid ${BORDER}`, borderRadius: 3, padding: 10, marginBottom: 10 },
  sectionTitle: { fontSize: 8, fontFamily: 'Outfit', fontWeight: 700, textTransform: 'uppercase', color: BLUEPRINT, marginBottom: 6, letterSpacing: 0.6 },
  row: { flexDirection: 'row', marginBottom: 4 },
  col: { flex: 1, paddingRight: 8 },
  label: { fontSize: 8, color: INK_MUTED, marginBottom: 1 },
  value: { fontSize: 9.5 },
  bodyText: { fontSize: 9.5, lineHeight: 1.5 },
  tileLabel: { fontSize: 7, color: INK_MUTED, textTransform: 'uppercase', letterSpacing: 0.3, marginTop: 2 },
  tableHeaderRow: { flexDirection: 'row', backgroundColor: SECTION_FILL, borderBottom: `1 solid ${BORDER}`, paddingVertical: 3 },
  tableRow: { flexDirection: 'row', borderBottom: `1 solid ${BORDER}`, paddingVertical: 3 },
  tableCell: { fontSize: 7.5, paddingHorizontal: 3 },
  colStatus: { width: '13%' },
  footerRow: { flexDirection: 'row', marginTop: 16, paddingTop: 10, borderTop: `1 solid ${BORDER}` },
  footerCol: { flex: 1 },
} as const;

/** 'under_review' -> 'Under review': the label form every PDF uses for an enum value. */
export function pdfLabel(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1).replace(/_/g, ' ');
}
