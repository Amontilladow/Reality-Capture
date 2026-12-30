// Turns the text of an RFI form (and its reply) into the fields of the Upload RFI screen. Label based: it reads
// "Subject: …", table rows ("Subject<tab>…") and headings with the value underneath. What it can't find stays
// empty for the user to type; it never guesses a value.
import type { RfiDiscipline } from '@engineeringos/types';

export interface RfiDocumentFields {
  reference?: string;
  subject?: string;
  question?: string;
  discipline?: RfiDiscipline;
  answer?: string;
  dueDate?: string;
}

const LABELS = {
  reference: /(?:rfi|request for information)\s*(?:ref(?:erence)?\.?|no\.?|number|#)|(?:our\s+)?ref(?:erence)?\.?\s*(?:no\.?|number)?/,
  // "informat\w*": the client's own form spells it "INFORMATON".
  subject: /subject|(?:(?:rfi|request for informat\w*) )?title/,
  discipline: /discipline|trade/,
  question: /(?:description of (?:the )?)?(?:query|question)s?(?: ?\/ ?clarification)?(?: description| details)?|information (?:required|requested)|description|clarification required/,
  answer: /(?:consultant(?:'s)?|engineer(?:'s)?|designer(?:'s)?|client(?:'s)?)? ?(?:response|reply|answer)(?: ?\/ ?(?:comments?|instruction))?/,
  dueDate: /(?:response|reply) (?:required|needed) (?:by|date)|required (?:by|date)|due date/,
} as const;
type Key = keyof typeof LABELS;

// Lines that end a multi-line question or reply.
const STOP = /^(?:attachments?|enclosures?|signature|signed|name|date|status|raised by|prepared by|reviewed by|approved by|distribution|copy to|cc|project|contractor|consultant|client|drawing ref\w*|spec\w* ref\w*|location|priority|cost impact|time impact)\b\s*[:\t]?/i;

/** The label at the start of a line and whatever follows it on the same line. */
function match(line: string, key: Key): string | null {
  // A separator (colon, dash, tab, two spaces) or nothing at all after the label: "Description of works
  // completed" inside a paragraph is not a heading.
  const m = new RegExp(`^\\s*(?:\\d+[.)]\\s*)?(?:${LABELS[key].source})\\s*(?:(?::|\\t| {2,}|\\s-\\s)\\s*(.*)|$)`, 'i').exec(line);
  return m ? (m[1] ?? '').trim() : null;
}

const isLabel = (line: string) => STOP.test(line.trim()) || (Object.keys(LABELS) as Key[]).some((k) => match(line, k) !== null);

// Forms with a tick-box column beside the question ("□ Specification", read by OCR as "2 Specification") put
// that column on the same lines as the text.
const SIDE_COLUMN = /(?:^|\s+)(?:attachments\s*:|(?:[□☐☒■▪◻]|\.?\d|[aoO])\s*(?:specifications?|drawings|b[o0]q|others))\s*$/i;

function single(lines: string[], key: Key): string | undefined {
  for (let i = 0; i < lines.length; i++) {
    const rest = match(lines[i], key);
    if (rest === null) continue;
    // A second cell on the same row ("Subject<tab>x<tab>Date<tab>y") is not part of the value.
    const value = rest.split(/\t| {3,}/)[0].trim() || (lines[i + 1] && !isLabel(lines[i + 1]) ? lines[i + 1].trim() : '');
    if (value) return value;
  }
  return undefined;
}

function block(lines: string[], key: Key): string | undefined {
  for (let i = 0; i < lines.length; i++) {
    const rest = match(lines[i], key);
    if (rest === null) continue;
    const out = [rest];
    for (let j = i + 1; j < lines.length && !isLabel(lines[j]); j++) out.push(lines[j].trim());
    const text = out.map((l) => l.replace(SIDE_COLUMN, '')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
    if (text) return text;
  }
  return undefined;
}

const DISCIPLINES: [RegExp, RfiDiscipline][] = [
  [/interior/i, 'interior_design'], [/struct/i, 'structural'], [/arch/i, 'architectural'], [/hvac/i, 'hvac'],
  [/mech/i, 'mechanical'], [/\belv\b/i, 'elv'], [/elec/i, 'electrical'], [/plumb|drain/i, 'plumbing'],
  [/\bmep\b|fire/i, 'mep_general'], [/\binfra/i, 'infra'], [/civil/i, 'civil'],
];

// A consultant's own reply sheet: a heading such as "AECOM Response:" with everything under it being the reply,
// including its own sub-headings. It beats the form's response box, which then only says "see below".
const REPLY_HEADING = /^\s*(?:[A-Z][\w&.'-]* ){0,3}(?:response|reply)\s*:\s*$/i;

function replySheet(lines: string[]): string | undefined {
  const start = lines.findIndex((l) => REPLY_HEADING.test(l));
  if (start < 0) return undefined;
  const out: string[] = [];
  for (let i = start + 1; i < lines.length; i++) {
    if (/^\s*page \d+ of \d+/i.test(lines[i]) || /^\s*quality request for informat/i.test(lines[i])) break;
    // The form's own box, typed after the reply sheet: "Refer to the response provided below", name and date.
    if (/^\s*refer to the (?:\w+ )?(?:response|reply)\b/i.test(lines[i])) break;
    out.push(lines[i].trim());
  }
  // Signatures under the reply come through as a stray word or two without punctuation.
  while (out.length && /^$|^(?:\S+\s*){1,3}$/.test(out[out.length - 1]) && !/[.:;)]$/.test(out[out.length - 1])) out.pop();
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() || undefined;
}

// The discipline code inside the RFI number ("…-RFI-EL-000001"). Tick boxes don't survive text extraction.
const CODES: Record<string, RfiDiscipline> = {
  AR: 'architectural', ST: 'structural', CV: 'civil', CI: 'civil', CW: 'civil', EL: 'electrical', ME: 'mechanical', HV: 'hvac',
  PL: 'plumbing', ELV: 'elv', MEP: 'mep_general', ID: 'interior_design', IN: 'infra',
};

function disciplineOf(line: string | undefined, reference: string | undefined): RfiDiscipline | undefined {
  const code = /[-/]RFI[-/]([A-Z]{2,3})[-/]/i.exec(reference ?? '')?.[1]?.toUpperCase();
  if (code && CODES[code]) return CODES[code];
  if (!line) return undefined;
  // A line naming several disciplines is the row of tick boxes, not the chosen one.
  const found = DISCIPLINES.filter(([re]) => re.test(line)).map(([, d]) => d);
  return /\barch/i.test(line) && /\belec/i.test(line) ? undefined : found[0];
}

/** "12/01/2027" (day first), "12-Jan-2027" or "2027-01-12" as an ISO date. */
function isoDate(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(value);
  const dmy = /\b(\d{1,2})[/.\- ](\d{1,2}|[A-Za-z]{3,9})[/.\- ](\d{4})\b/.exec(value);
  if (!iso && !dmy) return undefined;
  const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const [y, m, d] = iso
    ? [Number(iso[1]), Number(iso[2]), Number(iso[3])]
    : [Number(dmy![3]), /^\d/.test(dmy![2]) ? Number(dmy![2]) : months.indexOf(dmy![2].slice(0, 3).toLowerCase()) + 1, Number(dmy![1])];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? date.toISOString().slice(0, 10) : undefined;
}

// Some client forms give the question no heading: it is simply the text under the "Specification / drawing
// reference" row, down to the attachments column or the next box.
function underReferenceRow(lines: string[]): string | undefined {
  const start = lines.findIndex((l) => /^\s*specifications?\s*\/\s*drawings? reference\b/i.test(l));
  if (start < 0) return undefined;
  const out: string[] = [];
  for (let i = start + 1; i < lines.length; i++) {
    if (/^\s*(?:attachments\s*:|contractor(?:'s)? proposal|raised by|received by|response by)/i.test(lines[i])) break;
    out.push(lines[i].replace(SIDE_COLUMN, '').trim());
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() || undefined;
}

/** PDF text breaks at the page's line width. Rejoins a sentence cut that way; a new line stays after a full
 * stop or colon, and before a numbered or bulleted item. */
function unwrap(text: string | undefined): string | undefined {
  return text?.replace(/([^\n.:;,?!])[ \t]*\n(?!\s*(?:\d+\s*[-.)]|[-•*]|\n))/g, '$1 ');
}

export function parseRfiDocument(text: string): RfiDocumentFields {
  const lines = text.replace(/\r/g, '').split('\n');
  // A document number carrying "RFI" is the surest reference: form tables often put its label mid-row.
  const reference = /\b[A-Z0-9]{2,}(?:[-/][A-Z0-9]{1,})*[-/]RFI[-/][A-Z0-9\-/]*\d+\b/i.exec(text)?.[0] ?? single(lines, 'reference');
  return {
    reference: reference?.slice(0, 255),
    subject: single(lines, 'subject')?.slice(0, 500),
    question: unwrap(block(lines, 'question') ?? underReferenceRow(lines)),
    discipline: disciplineOf(single(lines, 'discipline'), reference),
    answer: unwrap(replySheet(lines) ?? block(lines, 'answer')),
    dueDate: isoDate(single(lines, 'dueDate')),
  };
}

/** A reply file: its "Response" section, or the whole text when it is a plain letter. */
export function parseRfiReply(text: string): string | undefined {
  const lines = text.replace(/\r/g, '').split('\n');
  return unwrap(replySheet(lines) ?? block(lines, 'answer') ?? (text.replace(/\n{3,}/g, '\n\n').trim() || undefined));
}
