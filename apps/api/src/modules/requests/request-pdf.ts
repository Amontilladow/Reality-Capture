import { PDFDocument, PDFFont, PDFImage, PDFPage, StandardFonts, degrees, rgb } from 'pdf-lib';
import { IT_ITEMS, TEAMS } from './request-rules';
import { LOGO_M4_JPG_BASE64, LOGO_MFOUR_JPG_BASE64 } from './request-logos';

/** What the printed form needs. Built by RequestsService from the request, its steps and the stored signature images. */
// Form payloads are shaped by the request type's field catalogue, so their keys are dynamic.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = Record<string, any>;
export interface PdfStep { id: string; roleKey: string; label: string; status: string; actedAt: string | Date | null; comment: string | null; actedByName: string; signature: Buffer | null }
export interface PdfRequest {
  number: number; status: string; typeName: string; typeKind: 'leave' | 'it' | 'generic'; formCode: string | null; brand: 'm4' | 'mfour';
  data: Loose; hrData: Loose; fulfilData: Loose; fields: { key: string; label: string; type: string }[];
  requesterName: string; requesterSignature: Buffer | null; submittedAt: string | Date | null; projectName: string | null; steps: PdfStep[];
}

const W = 595.28; const H = 841.89; const L = 60; const R = 535; // printable left/right edges
const RED = rgb(0.55, 0.09, 0.09); const GREY = rgb(0.93, 0.93, 0.93); const INK = rgb(0, 0, 0); const LINE = rgb(0.2, 0.2, 0.2);

const fmtDate = (v: unknown, long = false): string => {
  if (!v) return '';
  const d = new Date(typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00Z` : (v as string));
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', long ? { weekday: 'long', day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' } : { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Dubai' });
};
const s = (v: unknown): string => (v === null || v === undefined ? '' : String(v));

class Sheet {
  page!: PDFPage;
  constructor(readonly doc: PDFDocument, readonly reg: PDFFont, readonly bold: PDFFont, readonly ital: PDFFont) { this.add(); }
  add() { this.page = this.doc.addPage([W, H]); return this.page; }
  /** Standard PDF fonts cannot draw every character (Arabic names, emoji); those become "?" rather than failing the whole form. */
  safe(text: string, font: PDFFont): string {
    let out = '';
    for (const ch of text.replace(/[\r\n\t]+/g, ' ')) { try { font.encodeText(ch); out += ch; } catch { out += '?'; } }
    return out;
  }
  text(t: string, x: number, y: number, o: { size?: number; font?: PDFFont; color?: ReturnType<typeof rgb>; max?: number } = {}) {
    const font = o.font ?? this.reg; const size = o.size ?? 9;
    let str = this.safe(t, font);
    if (o.max) { while (str.length > 1 && font.widthOfTextAtSize(str, size) > o.max) str = str.slice(0, -1); }
    this.page.drawText(str, { x, y: H - y - size * 0.8, size, font, color: o.color ?? INK });
  }
  center(t: string, cx: number, y: number, o: { size?: number; font?: PDFFont; color?: ReturnType<typeof rgb> } = {}) {
    const font = o.font ?? this.reg; const size = o.size ?? 9; const str = this.safe(t, font);
    this.text(t, cx - font.widthOfTextAtSize(str, size) / 2, y, o);
  }
  /** Wraps long text to a width and returns the next free y. */
  para(t: string, x: number, y: number, width: number, o: { size?: number; font?: PDFFont; lead?: number; maxLines?: number } = {}) {
    const font = o.font ?? this.reg; const size = o.size ?? 9; const lead = o.lead ?? size + 3;
    const words = this.safe(t, font).split(' '); const lines: string[] = []; let cur = '';
    for (const w of words) { const next = cur ? `${cur} ${w}` : w; if (font.widthOfTextAtSize(next, size) > width && cur) { lines.push(cur); cur = w; } else cur = next; }
    if (cur) lines.push(cur);
    lines.slice(0, o.maxLines ?? 99).forEach((ln, i) => this.text(ln, x, y + i * lead, { size, font }));
    return y + Math.min(lines.length, o.maxLines ?? 99) * lead;
  }
  rect(x: number, y: number, w: number, h: number, fill?: ReturnType<typeof rgb>) {
    this.page.drawRectangle({ x, y: H - y - h, width: w, height: h, borderColor: LINE, borderWidth: 0.7, ...(fill ? { color: fill } : {}) });
  }
  hline(x1: number, x2: number, y: number, dashed = false) {
    this.page.drawLine({ start: { x: x1, y: H - y }, end: { x: x2, y: H - y }, thickness: 0.6, color: LINE, ...(dashed ? { dashArray: [1.5, 2] } : {}) });
  }
  check(x: number, y: number, on: boolean) {
    this.rect(x, y, 9, 9);
    if (on) { this.page.drawLine({ start: { x: x + 1.5, y: H - y - 4.5 }, end: { x: x + 3.8, y: H - y - 7.5 }, thickness: 1.2, color: INK }); this.page.drawLine({ start: { x: x + 3.8, y: H - y - 7.5 }, end: { x: x + 8, y: H - y - 1.5 }, thickness: 1.2, color: INK }); }
  }
  async image(buf: Buffer | null, x: number, y: number, maxW: number, maxH: number) {
    if (!buf) return;
    let img: PDFImage;
    try { img = buf[0] === 0x89 ? await this.doc.embedPng(buf) : await this.doc.embedJpg(buf); } catch { return; }
    const k = Math.min(maxW / img.width, maxH / img.height, 1);
    this.page.drawImage(img, { x, y: H - y - img.height * k, width: img.width * k, height: img.height * k });
  }
}

async function header(sh: Sheet, brand: 'm4' | 'mfour', company: string, title: string) {
  const logo = Buffer.from(brand === 'm4' ? LOGO_M4_JPG_BASE64 : LOGO_MFOUR_JPG_BASE64, 'base64');
  sh.rect(L, 36, 148, 74); await sh.image(logo, L + 2, 38, 144, 70);
  sh.rect(220, 36, R - 220, 45); sh.rect(220, 81, R - 220, 29);
  sh.center(company, (220 + R) / 2, 50, { size: 16, font: sh.bold, color: RED });
  sh.center(title, (220 + R) / 2, 89, { size: 11, font: sh.bold });
}

/** Signature image, then name and date underneath, inside a slot starting at x. */
async function signSlot(sh: Sheet, step: PdfStep | undefined, x: number, yTop: number, w: number) {
  if (!step) return;
  if (step.status === 'done') {
    await sh.image(step.signature, x, yTop, Math.min(w, 90), 30);
    sh.text(`${step.actedByName}  ${fmtDate(step.actedAt)}`, x, yTop + 31, { size: 6.5, max: w });
  } else if (step.status === 'rejected') sh.text('REJECTED', x, yTop + 8, { size: 9, font: sh.bold, color: RED });
}

function statusMark(sh: Sheet, req: PdfRequest) {
  const label = { pending: 'PENDING APPROVAL', rejected: 'REJECTED', cancelled: 'CANCELLED' }[req.status];
  if (!label) return;
  const color = req.status === 'pending' ? rgb(0.85, 0.55, 0.1) : rgb(0.75, 0.1, 0.1);
  for (const pg of sh.doc.getPages()) pg.drawText(label, { x: 120, y: H / 2 - 130, size: 46, font: sh.bold, color, opacity: 0.22, rotate: degrees(40) });
  sh.page = sh.doc.getPages()[0];
  const rej = req.steps.find((x) => x.status === 'rejected');
  if (rej) sh.para(`Rejected by ${rej.actedByName}${rej.comment ? `: ${rej.comment}` : ''}`, L, 20, R - L, { size: 8, font: sh.bold, maxLines: 2 });
  else if (req.status === 'pending') sh.text('Pending approval - not valid until all signatures are complete.', L, 20, { size: 8, font: sh.ital, color: RED });
}

const step = (req: PdfRequest, role: string) => req.steps.find((x) => x.roleKey === role);

async function leave(sh: Sheet, req: PdfRequest) {
  const d = req.data; const e = d.employee ?? {}; const hr = req.hrData ?? {};
  await header(sh, 'm4', 'M4 Contracting', 'Leave Application');
  sh.text('Personal Information', L, 118, { font: sh.bold, size: 8.5 });
  sh.rect(L, 128, R - L, 70);
  sh.text(`Name ${s(e.name).toUpperCase()}`, L + 2, 135, { font: sh.bold, size: 8.5, max: 230 });
  sh.text(`Emp ID:${s(e.employeeNo)}`, 304, 135, { font: sh.bold, size: 8.5 });
  sh.text(`Designation: ${s(e.designation ?? e.trade).toUpperCase()}`, L + 2, 156, { font: sh.bold, size: 8.5, max: 230 });
  sh.text(`Join Date: ${fmtDate(e.joinDate)}`, 304, 156, { font: sh.bold, size: 8.5 });
  sh.text(`Department: ${s(e.department)}`, L + 2, 175, { font: sh.bold, size: 8.5, max: 230 });
  sh.text(`Location/ Project:${s(req.projectName ?? e.project)}`, 304, 175, { font: sh.bold, size: 8.5, max: 225 });
  sh.text('Type of Leave:', L + 2, 188, { font: sh.bold, size: 8.5 }); sh.text(s(d.leaveType).replace(/^./, (c) => c.toUpperCase()), 128, 188, { size: 8.5 });

  sh.rect(L, 208, R - L, 28, GREY);
  sh.text('Leave From:', L + 2, 218, { font: sh.bold, size: 8.5 }); sh.text(fmtDate(d.from, true), 138, 218, { size: 8.5 });
  sh.text('Leave To:', 256, 218, { font: sh.bold, size: 8.5 }); sh.text(fmtDate(d.to, true), 306, 218, { size: 8.5 });
  sh.text('Total Days:', 440, 218, { font: sh.bold, size: 8.5 }); sh.text(s(d.totalDays), 505, 218, { size: 8.5 });

  sh.rect(L, 246, R - L, 26);
  sh.text('Replacement Required', L + 2, 255, { font: sh.bold, size: 8.5 });
  sh.check(193, 253, !!d.replacementRequired); sh.text('Yes', 206, 254, { size: 7.5 }); sh.check(273, 253, !d.replacementRequired); sh.text('No', 286, 254, { size: 7.5 });
  sh.text('Remarks:', 350, 255, { font: sh.bold, size: 8.5 }); sh.text(s(d.remarks), 395, 255, { size: 8, max: 135 });
  sh.text('Name of Replacement:', L + 2, 284, { font: sh.bold, size: 8.5 }); sh.text(s(d.replacementName), 165, 284, { size: 8.5, max: 130 });
  sh.text('Signature:', 304, 284, { size: 8.5 });
  sh.hline(L, R, 297);

  sh.text('Overseas Address & Contact details', L + 2, 303, { font: sh.bold, size: 8.5 });
  sh.rect(L, 313, R - L, 33);
  sh.text(`Contact No.:${s(d.overseasContact)}`, L + 2, 325, { font: sh.bold, size: 8, max: 150 });
  sh.text(`Email: ${s(d.overseasEmail)}`, 225, 325, { font: sh.bold, size: 8, max: 160 });
  sh.text(`Address :${s(d.overseasAddress)}`, 390, 325, { size: 6.5, max: 142 });

  await sh.image(req.requesterSignature, 200, 356, 160, 66);
  sh.text(`Name :${s(e.name).toUpperCase()}`, L + 2, 447, { size: 8.5, max: 155 }); sh.text('Signature:', 224, 447, { size: 8.5 });
  sh.text(`Date:  ${fmtDate(req.submittedAt)}`, 392, 447, { size: 8.5 });

  sh.text('Management Approval', L, 465, { font: sh.bold, size: 8.5 });
  sh.rect(L, 475, R - L, 62);
  const slots: [string, string, number][] = [['Dept. /Project Manager', 'department_head', L + 2], ['Projects Director', 'projects_director', 224], ['Operations Director', 'operations_manager', 392]];
  for (const [label, role, x] of slots) {
    await signSlot(sh, step(req, role), x, 480, 140);
    sh.text(label, x, 524, { font: sh.bold, size: 8.5 });
  }

  sh.text('For HR Department Use', L, 546, { font: sh.bold, size: 8.5 });
  sh.rect(L, 556, R - L, 237);
  const num = (v: unknown) => (v === null || v === undefined ? '' : s(v));
  sh.text('Last Leave From:', L + 2, 566, { font: sh.bold, size: 8.5 }); sh.text(fmtDate(hr.lastLeaveFrom), 142, 566, { size: 8 });
  sh.text('To:', 254, 566, { font: sh.bold, size: 8.5 }); sh.text(fmtDate(hr.lastLeaveTo), 272, 566, { size: 8 });
  sh.text('# of days:', 336, 566, { font: sh.bold, size: 8.5 }); sh.text(num(hr.lastLeaveDays), 388, 566, { size: 8 });
  sh.text('Delay days:', 440, 566, { font: sh.bold, size: 8.5 }); sh.text(num(hr.delayDays), 497, 566, { size: 8 });
  sh.text('Entitled Days:', L + 2, 588, { font: sh.bold, size: 8.5 }); sh.text(num(hr.entitledDays), 142, 588, { size: 8 });
  sh.text('New Balance:', 254, 588, { font: sh.bold, size: 8.5 }); sh.text(num(hr.newBalance), 330, 588, { size: 8 });
  sh.hline(L, R, 612, true);
  sh.text('Passport Expiry:', L + 2, 622, { font: sh.bold, size: 8.5 }); sh.text(fmtDate(hr.passportExpiry), 142, 622, { size: 8 });
  sh.text('Visa Expiry:', 254, 622, { font: sh.bold, size: 8.5 }); sh.text(fmtDate(hr.visaExpiry), 316, 622, { size: 8 });
  sh.text('Labour Card Expiry:', 392, 622, { font: sh.bold, size: 8.5 }); sh.text(fmtDate(hr.labourCardExpiry), 480, 622, { size: 8 });
  sh.hline(L, R, 640);
  sh.text('Eligible for Ticket :', L + 2, 649, { font: sh.bold, size: 8.5 });
  sh.check(193, 647, hr.ticketEligible === true); sh.text('Yes', 206, 648, { size: 7.5 }); sh.check(273, 647, hr.ticketEligible === false); sh.text('No', 286, 648, { size: 7.5 });
  sh.text('Remarks:', 350, 649, { font: sh.bold, size: 8.5 }); sh.text(s(hr.remarks), 395, 649, { size: 8, max: 135 });
  sh.hline(L, R, 665);
  sh.text('Comments:', L + 2, 689, { font: sh.bold, size: 8.5 });
  sh.hline(136, 482, 679, true); sh.hline(136, 482, 697, true);
  if (hr.comments) sh.para(s(hr.comments), 138, 668, 342, { size: 8, lead: 18, maxLines: 2 });
  await signSlot(sh, step(req, 'hr_admin_manager'), L + 2, 722, 160);
  await signSlot(sh, step(req, 'general_manager'), 340, 722, 160);
  sh.text('HR& Administration Manager:', L + 2, 780, { font: sh.bold, size: 8.5 });
  sh.text('General Manager:', 340, 780, { font: sh.bold, size: 8.5 });
  sh.text(req.formCode ?? 'Form #HR 5.1. Rev.01. Nov.2025.', 395, 802, { font: sh.bold, size: 7.5 });
}

const COLS = [L + 2, 232, 392];
function grid(sh: Sheet, keys: string[], chosen: Set<string>, y0: number, rowH: number, rest: Record<string, string>) {
  const rows = Math.ceil(keys.length / 3);
  sh.rect(L, y0, R - L, rows * rowH);
  keys.forEach((k, i) => {
    const r = Math.floor(i / 3); const c = i % 3; const y = y0 + r * rowH;
    if (c === 0 && r > 0) sh.hline(L, R, y);
    sh.check(COLS[c] + 1, y + 4, chosen.has(k));
    const room = R - (COLS[c] + 15) - 4;
    sh.text(IT_ITEMS[k]?.label ?? k, COLS[c] + 15, y + 5, { size: 8, max: room });
    if (k in rest && chosen.has(k) && rest[k]) sh.text(rest[k], COLS[c] + 15, y + 12, { size: 6, max: room });
  });
  return y0 + rows * rowH;
}

async function it(sh: Sheet, req: PdfRequest) {
  const d = req.data; const e = d.employee ?? {}; const chosen = new Set<string>(Array.isArray(d.items) ? d.items : []);
  await header(sh, 'mfour', 'MFour Building Contracting', 'IT Service Request');
  sh.text('You are requested to provide to perform the necessary procedure to provide the above requests', L, 124, { size: 8 });
  sh.text('Employee Details:', L, 150, { font: sh.bold, size: 8.5 }); sh.hline(L, 134 + L, 160);
  sh.text('Employee Name:', L + 6, 170, { size: 8.5 }); sh.text(s(e.name), 150, 170, { size: 8.5, max: 140 });
  sh.text('Employee No:', 300, 170, { size: 8.5 }); sh.text(s(e.employeeNo), 370, 170, { size: 8.5 });
  sh.text('Trade:', L + 6, 188, { size: 8.5 }); sh.text(s(e.trade ?? e.designation), 150, 188, { size: 8.5, max: 140 });
  sh.text('Department:', 300, 188, { size: 8.5 }); sh.text(s(e.department), 370, 188, { size: 8.5, max: 160 });
  sh.text('Mobile No.:', L + 6, 206, { size: 8.5 }); sh.text(s(e.mobile), 150, 206, { size: 8.5 });
  sh.text('Project Code:', 300, 206, { size: 8.5 }); sh.text(s(req.projectName ?? e.project), 370, 206, { size: 8.5, max: 160 });
  sh.text('Signature:', L + 6, 226, { size: 8.5 }); await sh.image(req.requesterSignature, 150, 222, 110, 26);
  sh.text(`Reason for the Request: ${s(d.reason)}`, L, 258, { font: sh.bold, size: 8.5, max: 300 });
  if (d.team) sh.text(`Responsible Team: ${TEAMS[d.team] ?? s(d.team)}`, 380, 258, { font: sh.bold, size: 8.5 });
  sh.text('Software issues:', L, 272, { font: sh.bold, size: 8.5 });
  const shown = (g: string) => Object.keys(IT_ITEMS).filter((k) => IT_ITEMS[k].group === g && (!(IT_ITEMS[k].legacy || IT_ITEMS[k].extra) || chosen.has(k)));
  const sw = shown('software');
  const hw = shown('hardware');
  let y = grid(sh, sw, chosen, 284, 17, { other_software: s(d.otherSoftware) });
  sh.text('Purpose:', L, y + 6, { font: sh.ital, size: 8.5 });
  y = sh.para(s(d.softwarePurpose), L + 44, y + 6, R - L - 44, { size: 8, maxLines: 2 });
  y = Math.max(y, 284 + Math.ceil(sw.length / 3) * 17 + 30) + 6;
  sh.text('Hardware and Networking issues:', L, y, { font: sh.bold, size: 8.5 });
  y = grid(sh, hw, chosen, y + 12, 17, { other_hardware: s(d.otherHardware) });
  sh.text('Purpose:', L, y + 6, { font: sh.ital, size: 8.5 });
  y = sh.para(s(d.hardwarePurpose), L + 44, y + 6, R - L - 44, { size: 8, maxLines: 2 });
  y += 10;
  if (y > 566) { sh.add(); y = 60; } // many items chosen: the approvals continue on a second page

  sh.text('Approved by:', L, y, { font: sh.bold, size: 8.5 }); y += 12;
  sh.rect(L, y, R - L, 22, GREY); sh.center('Dept. / Project', (L + 230) / 2 + 20, y + 7, { font: sh.bold, size: 8.5, color: rgb(0.2, 0.25, 0.5) }); sh.center('Name', 380, y + 7, { font: sh.bold, size: 8.5, color: rgb(0.2, 0.25, 0.5) });
  y += 22;
  const rows: [string, string][] = [['Direct Manager', 'direct_manager'], ['HR Manager', 'hr_manager'], ['Approved By General Manager', 'general_manager']];
  for (const [label, role] of rows) {
    sh.rect(L, y, R - L, 32); sh.page.drawLine({ start: { x: 232, y: H - y }, end: { x: 232, y: H - y - 32 }, thickness: 0.7, color: LINE });
    sh.text(label, L + 6, y + 11, { size: 8.5 });
    const st = step(req, role);
    if (st?.status === 'done') { await sh.image(st.signature, 240, y + 2, 100, 28); sh.text(st.actedByName, 350, y + 7, { size: 8, max: 175 }); sh.text(fmtDate(st.actedAt), 350, y + 19, { size: 7, max: 175 }); }
    else if (st?.status === 'rejected') sh.text('REJECTED', 240, y + 11, { size: 9, font: sh.bold, color: RED });
    y += 32;
  }
  sh.rect(L, y, R - L, 18, GREY); sh.center('For IT Department Approval & Action', (L + R) / 2, y + 5, { font: sh.bold, size: 8.5, color: rgb(0.2, 0.25, 0.5) });
  y += 18; sh.rect(L, y, R - L, 84);
  const ft = req.fulfilData ?? {}; const itStep = step(req, 'it_manager');
  if (ft.notes) sh.para(s(ft.notes), L + 6, y + 8, R - L - 12, { size: 8.5, maxLines: 5 });
  if (itStep?.status === 'done') {
    await sh.image(itStep.signature, L + 6, y + 46, 100, 28);
    sh.text(`${itStep.actedByName}  ${fmtDate(itStep.actedAt)}`, 190, y + 66, { size: 8, max: 330 });
  }
  sh.text(req.formCode ?? 'Form #Mfour-HR 001 Rev.00. Jan 2025.', 368, 802, { font: sh.bold, size: 7.5 });
}

async function generic(sh: Sheet, req: PdfRequest) {
  const d = req.data; const e = d.employee ?? {};
  await header(sh, req.brand, req.brand === 'm4' ? 'M4 Contracting' : 'MFour Building Contracting', req.typeName);
  sh.text('Requested by', L, 124, { font: sh.bold, size: 8.5 });
  sh.rect(L, 134, R - L, 40);
  sh.text(`Name: ${s(e.name)}`, L + 6, 142, { size: 8.5, max: 230 }); sh.text(`Emp no.: ${s(e.employeeNo)}`, 304, 142, { size: 8.5 });
  sh.text(`Department: ${s(e.department)}`, L + 6, 158, { size: 8.5, max: 230 }); sh.text(`Project: ${s(req.projectName ?? e.project)}`, 304, 158, { size: 8.5, max: 225 });
  let y = 192; sh.text('Request details', L, y, { font: sh.bold, size: 8.5 }); y += 12;
  for (const f of req.fields) {
    const v = d[f.key]; if (v === undefined || v === null || v === '' || v === false) continue;
    sh.text(`${f.label}:`, L + 2, y, { font: sh.bold, size: 8.5, max: 160 });
    y = Math.max(sh.para(f.type === 'checkbox' ? 'Yes' : f.type === 'date' ? fmtDate(v, true) : s(v), 232, y, R - 232, { size: 8.5, maxLines: 6 }), y + 12) + 4;
    if (y > 520) break;
  }
  y = Math.max(y + 10, 540); sh.text('Approvals', L, y, { font: sh.bold, size: 8.5 }); y += 12;
  const sigs = req.steps.filter((x) => x.status !== 'skipped');
  for (const st of sigs.slice(0, 5)) {
    sh.rect(L, y, R - L, 38); sh.text(st.label, L + 6, y + 14, { size: 8.5, max: 160 });
    if (st.status === 'done') { await sh.image(st.signature, 240, y + 3, 100, 32); sh.text(st.actedByName, 350, y + 10, { size: 8, max: 175 }); sh.text(fmtDate(st.actedAt), 350, y + 22, { size: 7 }); }
    else if (st.status === 'rejected') sh.text('REJECTED', 240, y + 14, { size: 9, font: sh.bold, color: RED });
    y += 38;
  }
  if (req.formCode) sh.text(req.formCode, 395, 802, { font: sh.bold, size: 7.5 });
}

export async function buildRequestPdf(req: PdfRequest): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const sh = new Sheet(doc, await doc.embedFont(StandardFonts.TimesRoman), await doc.embedFont(StandardFonts.TimesRomanBold), await doc.embedFont(StandardFonts.TimesRomanItalic));
  doc.setTitle(`${req.typeName} ${req.number}`); doc.setProducer('M4OS');
  if (req.typeKind === 'leave') await leave(sh, req); else if (req.typeKind === 'it') await it(sh, req); else await generic(sh, req);
  statusMark(sh, req);
  return Buffer.from(await doc.save());
}
