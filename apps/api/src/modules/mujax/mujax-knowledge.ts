import { readFileSync } from 'fs';
import { resolve } from 'path';

// apps/web/public/mascot/knowledge.json is the one knowledge base: the browser searches it, this module
// reads the same file. The path is the same from src/modules/mujax and dist/modules/mujax, and the
// Dockerfile copies the file to the same place in the image.
const KNOWLEDGE_PATH = resolve(__dirname, '../../../../web/public/mascot/knowledge.json');

interface Page { id: string; name: string; purpose?: string; admin_only?: boolean }
interface Knowledge {
  pages: Page[];
  glossary: Array<{ id: string; term: string; definition: string }>;
  faq: Array<{ id: string; question: string; answer: string }>;
  flows: Array<{ id: string; title: string; summary?: string; steps?: string[]; watch_out?: string[] }>;
}

let cached: { knowledge: Knowledge; entries: Map<string, string> } | null = null;

function load() {
  if (cached) return cached;
  const knowledge = JSON.parse(readFileSync(KNOWLEDGE_PATH, 'utf8')) as Knowledge;
  const entries = new Map<string, string>();
  for (const g of knowledge.glossary) entries.set(g.id, `${g.term}: ${g.definition}`);
  for (const f of knowledge.faq) entries.set(f.id, `${f.question}\n${f.answer}`);
  for (const f of knowledge.flows) {
    const steps = (f.steps ?? []).map((step, i) => `${i + 1}. ${step}`);
    entries.set(f.id, [f.title, f.summary, ...steps, ...(f.watch_out ?? []).map((w) => `Note: ${w}`)].filter(Boolean).join('\n'));
  }
  cached = { knowledge, entries };
  return cached;
}

// Pages are always listed (about 1,000 tokens), so a question worded unlike any entry can still be
// pointed to the right place. Admin-only pages are left out for everyone else, as in the browser.
export function buildKnowledgeBlock(entryIds: string[], isAdmin: boolean): string {
  const { knowledge, entries } = load();
  const pages = knowledge.pages.filter((p) => isAdmin || !p.admin_only).map((p) => `- ${p.name}: ${p.purpose ?? ''}`);
  const found = [...new Set(entryIds)].map((id) => entries.get(id)).filter((text): text is string => !!text);
  return `M4OS pages:\n${pages.join('\n')}\n\nHelp entries found for this question:\n${found.join('\n\n') || '(none)'}`;
}
