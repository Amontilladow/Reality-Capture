import type { OiAddress, OiAttachmentMeta, OiMessage } from './openinbox/openinbox.client';
import type { MailIntakeAddress, MailIntakeTarget } from './mail-intake.types';

// Pure decisions for mail intake: which configured address a mail was sent to, whether its sender is allowed,
// whether it answers an existing item, and which of its files can be filed. No I/O here, so every rule is unit tested.

/** Every form a recipient can take: as written, lower case, and without a +tag (ybv-rfi+consultant@x -> ybv-rfi@x). */
export function recipientForms(list: Array<OiAddress | string | null | undefined>): string[] {
  const out = new Set<string>();
  for (const item of list) {
    const raw = typeof item === 'string' ? item : item?.address;
    if (!raw) continue;
    const a = raw.trim().toLowerCase();
    if (!a.includes('@')) continue;
    out.add(a);
    const [local, domain] = [a.slice(0, a.lastIndexOf('@')), a.slice(a.lastIndexOf('@') + 1)];
    const plus = local.indexOf('+');
    if (plus > 0) out.add(`${local.slice(0, plus)}@${domain}`);
  }
  return [...out];
}

/** The first active configured address the mail was sent to (To, Cc or the delivered-to address). */
export function matchIntakeAddress(addresses: MailIntakeAddress[], m: Pick<OiMessage, 'to' | 'cc' | 'deliveredTo'>): MailIntakeAddress | null {
  const forms = recipientForms([...(m.to ?? []), ...(m.cc ?? []), m.deliveredTo ?? null]);
  return addresses.find((a) => a.isActive && forms.includes(a.address.toLowerCase())) ?? null;
}

/** With no allow-list every sender is accepted; otherwise the sender's domain (or a subdomain of it) must be listed. */
export function senderAllowed(address: Pick<MailIntakeAddress, 'allowedSenderDomains'>, from: string): boolean {
  const list = (address.allowedSenderDomains ?? []).map((d) => d.trim().toLowerCase().replace(/^@/, '')).filter(Boolean);
  if (!list.length) return true;
  const domain = from.trim().toLowerCase().split('@').pop() ?? '';
  return list.some((d) => domain === d || domain.endsWith(`.${d}`));
}

const REPLY_PREFIX = /^\s*((re|aw|sv|fw|fwd|tr|رد|إعادة توجيه)\s*(\[\d+\])?\s*[:：]\s*)+/i;

export function isReplySubject(subject: string): boolean {
  return REPLY_PREFIX.test(subject ?? '');
}

/** The subject without Re:/Fwd: prefixes, for titles. */
export function cleanSubject(subject: string): string {
  return (subject ?? '').replace(REPLY_PREFIX, '').replace(/\s+/g, ' ').trim();
}

// M4OS numbers: RFIs are {Project}-{Org}-RFI-{Discipline}-{0001} (rfis.service.ts), snags {Project}-SNAG-{0001}.
const RFI_NUMBER = /\b([A-Z0-9]{1,20}-[A-Z0-9]{1,20}-RFI-[A-Z]{2,5}-\d{4,})\b/i;
const SNAG_NUMBER = /\b([A-Z0-9]{1,20}-SNAG-\d{4,})\b/i;

/** An RFI or snag number quoted in the subject, so a reply can be attached to that item. */
export function referencedNumber(subject: string): { kind: 'rfi' | 'snag'; number: string } | null {
  const s = subject ?? '';
  const rfi = RFI_NUMBER.exec(s);
  if (rfi) return { kind: 'rfi', number: rfi[1].toUpperCase() };
  const snag = SNAG_NUMBER.exec(s);
  if (snag) return { kind: 'snag', number: snag[1].toUpperCase() };
  return null;
}

/** Plain text of a mail: its text part, or its HTML with tags removed. Capped, since it becomes an RFI question or snag description. */
export function plainBody(m: Pick<OiMessage, 'text' | 'html' | 'snippet'>, max = 20_000): string {
  let text = (m.text ?? '').trim();
  if (!text && m.html) {
    text = m.html
      .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|tr|h\d)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
      .replace(/[ \t]+/g, ' ').replace(/\n\s*\n\s*\n+/g, '\n\n').trim();
  }
  if (!text) text = (m.snippet ?? '').trim();
  return text.length > max ? `${text.slice(0, max)}\n\n[Message shortened: the full mail is in OpenInbox.]` : text;
}

export function safeFilename(name: string | null | undefined, fallback = 'attachment'): string {
  const base = (name ?? '').split(/[\\/]/).pop() ?? '';
  const clean = base.replace(/[\u0000-\u001f\u007f"<>|:*?]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 180);
  return clean || fallback;
}

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

export interface FileRule { allowedExtensions: ReadonlySet<string> | readonly string[]; maxBytes: number; maxFiles: number }

export type FileDecision = { attachment: OiAttachmentMeta; name: string } & ({ ok: true } | { ok: false; reason: 'not_stored' | 'type' | 'size' | 'too_many' | 'inline' });

/**
 * Which attachments can be filed. Inline images (signatures, logos) are skipped, except for snags, where a phone
 * often puts the site photo inline. A file OpenInbox did not keep (no attachment storage, mail over 950 KB) is
 * reported as not stored rather than silently missing.
 */
export function decideFiles(attachments: OiAttachmentMeta[], target: MailIntakeTarget, rule: FileRule): FileDecision[] {
  const allowed = new Set([...rule.allowedExtensions].map((e) => e.toLowerCase()));
  let accepted = 0;
  return (attachments ?? []).map((a): FileDecision => {
    const name = safeFilename(a.filename);
    const image = /^image\//i.test(a.contentType ?? '');
    if (a.inline && !(target === 'snag' && image)) return { attachment: a, name, ok: false, reason: 'inline' };
    if (!a.stored) return { attachment: a, name, ok: false, reason: 'not_stored' };
    if (!allowed.has(extensionOf(name))) return { attachment: a, name, ok: false, reason: 'type' };
    if (a.size > rule.maxBytes) return { attachment: a, name, ok: false, reason: 'size' };
    if (accepted >= rule.maxFiles) return { attachment: a, name, ok: false, reason: 'too_many' };
    accepted += 1;
    return { attachment: a, name, ok: true };
  });
}

/**
 * A starting point for registering an emailed drawing: the file name usually is the drawing number, often with
 * its revision ("YBV-SD-MEP-0012_Rev B.pdf", "YBV-SD-MEP-0012-R03.pdf"). Only a suggestion: the reviewer confirms
 * every field before anything is registered.
 */
export function suggestDrawingFields(filename: string, subject: string): { drawingNumber: string; revisionNumber: string; drawingTitle: string } {
  const stem = filename.replace(/\.[^.]+$/, '').trim();
  const rev = /[\s_\-.(]+(?:rev(?:ision)?\.?\s*|r)([A-Z0-9]{1,4})\)?$/i.exec(stem);
  const number = (rev ? stem.slice(0, rev.index) : stem).replace(/[\s_]+$/g, '').trim();
  return {
    drawingNumber: number.toUpperCase().slice(0, 120),
    revisionNumber: rev ? rev[1].toUpperCase() : '',
    drawingTitle: (cleanSubject(subject) || number).slice(0, 255),
  };
}
