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
  subject: /subject|title|rfi title/,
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
    const out = rest ? [rest] : [];
    for (let j = i + 1; j < lines.length && !isLabel(lines[j]); j++) out.push(lines[j].trim());
    const text = out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    if (text) return text;
  }
  return undefined;
}

const DISCIPLINES: [RegExp, RfiDiscipline][] = [
  [/interior/i, 'interior_design'], [/struct/i, 'structural'], [/arch/i, 'architectural'], [/hvac/i, 'hvac'],
  [/mech/i, 'mechanical'], [/\belv\b/i, 'elv'], [/elec/i, 'electrical'], [/plumb|drain/i, 'plumbing'],
  [/\bmep\b|fire/i, 'mep_general'], [/\binfra/i, 'infra'], [/civil/i, 'civil'],
];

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

export function parseRfiDocument(text: string): RfiDocumentFields {
  const lines = text.replace(/\r/g, '').split('\n');
  const reference = single(lines, 'reference') ?? /\b[A-Z0-9]{2,}(?:[-/][A-Z0-9]{1,})*[-/]RFI[-/][A-Z0-9\-/]*\d+\b/i.exec(text)?.[0];
  const disciplineText = single(lines, 'discipline');
  return {
    reference: reference?.slice(0, 255),
    subject: single(lines, 'subject')?.slice(0, 500),
    question: block(lines, 'question'),
    discipline: disciplineText ? DISCIPLINES.find(([re]) => re.test(disciplineText))?.[1] : undefined,
    answer: block(lines, 'answer'),
    dueDate: isoDate(single(lines, 'dueDate')),
  };
}

/** A reply file: its "Response" section, or the whole text when it is a plain letter. */
export function parseRfiReply(text: string): string | undefined {
  const lines = text.replace(/\r/g, '').split('\n');
  return block(lines, 'answer') ?? (text.replace(/\n{3,}/g, '\n\n').trim() || undefined);
}
