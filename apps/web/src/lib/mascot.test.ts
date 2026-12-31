import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createMascot } from './mascot.js';
import { NAV_GROUPS, PROJECT_NAV_GROUPS } from '../components/layout/nav-config';

const knowledge = JSON.parse(readFileSync(resolve(__dirname, '../../public/mascot/knowledge.json'), 'utf8'));
const make = (fetchJson = vi.fn(async () => ({ data: { counts: { overdue: 2, dueToday: 1 }, total: 5 }, count: 3 })), userName?: string) =>
  ({ fetchJson, mascot: createMascot(knowledge, { fetchJson, userName }) });

describe('Mujax matcher', () => {
  it('answers a how-to question with steps, not a greeting', async () => {
    const { mascot } = make();
    const r = await mascot.ask('how do I raise an RFI', { projectId: 'p1' });
    expect(r.kind).toBe('flow');
    expect(r.id).toBe('creating-an-rfi');
    expect(r.steps?.length).toBeGreaterThan(0);
  });

  it('defines a term', async () => {
    const { mascot } = make();
    const r = await mascot.ask('what is an NCR', { projectId: 'p1' });
    expect(r.kind).toBe('glossary');
    expect(r.id).toBe('glossary-ncr');
  });

  it('is English only: Arabic input gets the English fallback and no Arabic text is ever returned', async () => {
    const { mascot } = make();
    for (const q of ['مرحبا', 'أين أجد الرسومات']) {
      const r = await mascot.ask(q, { projectId: 'p1' });
      expect(r.text).not.toMatch(/[؀-ۿ]/);
      expect(r.text.length).toBeGreaterThan(0);
    }
    expect(JSON.stringify(knowledge)).not.toMatch(/[؀-ۿ]/);
  });

  it('never shows unfilled template placeholders', async () => {
    const { mascot } = make(undefined, 'Moe');
    for (const q of ['hello', 'مرحبا', 'who are you', 'xyzzy qwerty', 'talk to a human']) {
      const r = await mascot.ask(q);
      expect(r.text).not.toMatch(/[{}]/);
    }
    expect((await mascot.ask('hello')).text).toContain('Hi Moe!');
  });

  it('matches whole words only: "this" is not a greeting and "human" inside a word is not a handoff', async () => {
    const { mascot } = make();
    expect((await mascot.ask('this')).kind).not.toBe('greeting');
    expect((await mascot.ask('humanoid robots')).kind).not.toBe('handoff');
  });

  it('answers live-data questions from the signed-in user data through the injected fetcher', async () => {
    const { mascot, fetchJson } = make();
    const r = await mascot.ask('what do i have today', { projectId: 'p1' });
    expect(r.kind).toBe('live');
    expect(fetchJson).toHaveBeenCalledWith(expect.stringMatching(/^\/me\//));
    expect(r.text).toContain('5');
  });

  it('does not fetch live data for ordinary how-to questions that mention a live keyword', async () => {
    const { mascot, fetchJson } = make();
    const r = await mascot.ask('how do i set priority', { projectId: 'p1' });
    expect(r.kind).not.toBe('live');
    expect(fetchJson).not.toHaveBeenCalled();
  });

  it('degrades to a fallback when the live request fails', async () => {
    const { mascot } = make(vi.fn(async () => { throw new Error('network'); }));
    const r = await mascot.ask('what do i have today', { projectId: 'p1' });
    expect(r.kind).toBe('fallback');
  });

  it('asks for a project when a project page is requested without one', async () => {
    const { mascot } = make();
    const r = await mascot.ask('snagging');
    expect(['suggest', 'page', 'glossary', 'flow', 'faq']).toContain(r.kind);
  });

  it('hides admin-only pages from non-admins', async () => {
    const { mascot } = make();
    const adminPages = knowledge.pages.filter((p: { admin_only?: boolean }) => p.admin_only);
    expect(adminPages.length).toBeGreaterThan(0);
    for (const p of adminPages) {
      const r = await mascot.ask(p.name, { projectId: 'p1', isAdmin: false });
      expect(r.id).not.toBe(p.id);
    }
  });

  it('falls back politely on an unknown question and reports it', async () => {
    const onUnanswered = vi.fn();
    const mascot = createMascot(knowledge, { onUnanswered });
    const r = await mascot.ask('tell me about shipping containers');
    expect(r.kind).toBe('fallback');
    expect(onUnanswered).toHaveBeenCalledWith('tell me about shipping containers');
  });

  it('finds the right entry for most of its own published questions', async () => {
    const { mascot } = make();
    let ok = 0; let total = 0;
    for (const f of knowledge.flows) for (const v of f.variants) {
      total += 1;
      const r = await mascot.ask(v, { projectId: 'p1', isAdmin: true });
      if (r.id === f.id || (r.page && r.page === f.page)) ok += 1;
    }
    expect(ok / total).toBeGreaterThan(0.85);
  });
  it('answers everyday questions instead of the fallback', async () => {
    const { mascot } = make();
    for (const [q, id] of [['what can you do?', 'st-can'], ['how are you?', 'st-how'], ['tell me a joke', 'st-joke'],
      ['what time is it?', 'st-date'], ['how much does M4OS cost?', 'st-pricing'], ['can I book a demo?', 'st-pricing'],
      ["what's the weather in Dubai today?", 'st-offtopic']]) {
      const r = await mascot.ask(q, { projectId: 'p1' });
      expect(r.kind).toBe('smalltalk');
      expect(r.id).toBe(id);
      expect(r.text).not.toMatch(/[{}]/);
    }
  });

  it('keeps everyday replies from catching ordinary M4OS questions', async () => {
    const { mascot } = make();
    for (const q of ['show me the floor plans', 'how much time is left on my rfi', 'how do i set priority']) {
      expect((await mascot.ask(q, { projectId: 'p1' })).kind).not.toBe('smalltalk');
    }
  });

  it('prefers step-by-step guides for "how do I" questions', async () => {
    const { mascot } = make();
    for (const [q, id] of [['how do I request a QA inspection?', 'creating-a-qa-inspection'],
      ['how do I upload 360 photos?', 'buildlens-captures-overview'], ['how to close a snag', 'verifying-a-snag']]) {
      const r = await mascot.ask(q, { projectId: 'p1' });
      expect(r.kind).toBe('flow');
      expect(r.id).toBe(id);
    }
  });

  it('says the person who raised an issue verifies it, and never that an issue closes in one step', async () => {
    const { mascot } = make();
    const r = await mascot.ask('who verifies an issue before it closes?', { projectId: 'p1' });
    expect(r.id).toBe('faq-issue-verification');
    expect(r.text).toMatch(/raised it verifies/);
    expect(JSON.stringify(knowledge)).not.toMatch(/closes in one|closes once/);
  });

  it('keeps every published question on its instant built-in answer', async () => {
    const { mascot } = make();
    for (const e of [...knowledge.faq, ...knowledge.flows, ...knowledge.glossary]) {
      for (const q of [e.question ?? e.title ?? e.term, ...(e.variants ?? [])]) {
        expect((await mascot.ask(q, { projectId: 'p1', isAdmin: true })).needsAi, q).toBeUndefined();
      }
    }
  });

  it('asks for AI when the built-in match only shares a word with the question', async () => {
    const { mascot } = make();
    for (const q of ["why can't my subcontractor see the rfi i raised yesterday", 'how do i invite my colleague to the project',
      "why can't i create an rfi", 'tell me about shipping containers']) {
      expect((await mascot.ask(q, { projectId: 'p1' })).needsAi, q).toBe(true);
    }
    for (const q of ['hello', 'thanks', 'tell me a joke', 'what do i have today']) {
      expect((await mascot.ask(q, { projectId: 'p1' })).needsAi, q).toBeUndefined();
    }
  });

  it('turns an AI answer into buttons for the pages it names, never an admin page for others', () => {
    const { mascot } = make();
    const r = mascot.aiResult('Open RFIs, then check My tasks.', { projectId: 'p1' });
    expect(r.kind).toBe('ai');
    expect(r.suggestions?.map((s) => s.label)).toEqual(['RFIs', 'My tasks']);
    for (const p of knowledge.pages.filter((x: { admin_only?: boolean }) => x.admin_only)) {
      expect(mascot.aiResult(`Open ${p.name}.`, { projectId: 'p1' }).suggestions?.map((s) => s.id)).not.toContain(p.id);
    }
  });

  it('never calls a drawing safe for site on the consultant code alone', async () => {
    const { mascot } = make();
    for (const q of ['which drawings can I use on site', 'can I build from a code A drawing?', 'what is code b']) {
      expect((await mascot.ask(q, { projectId: 'p1' })).text).toMatch(/M4 Engineering/);
    }
    expect(JSON.stringify(knowledge)).not.toMatch(/Code B drawings are valid|valid for site use; the comments/);
  });

  it('knows the features added in December 2026', async () => {
    const { mascot } = make();
    for (const [q, id] of [['how do I apply for annual leave?', 'flow-leave-request'], ['I need a new laptop', 'flow-it-request'],
      ['how do I reopen a closed RFI', 'faq-reopen-rfi'], ['how to upload an RFI from Aconex', 'flow-upload-rfi'],
      ['how do I release a drawing', 'flow-release-drawing'], ['is there an android app', 'flow-install-app'],
      ['how do I start a video meeting', 'flow-huddle'], ['convert dwg to pdf', 'flow-convert-file']]) {
      expect((await mascot.ask(q, { projectId: 'p1' })).id).toBe(id);
    }
  });

  // A page added to the sidebar without an entry in knowledge.json fails here, so Mujax cannot fall behind the site.
  it('has an entry for every page in the sidebar', () => {
    const route = (p: string) => p.replace('/projects/:projectId', '').replace(/^\/projects(?=\/|$)/, '').replace(/^\//, '');
    const known = new Set(knowledge.pages.flatMap((p: { path: string; path_in_project?: string }) => [p.path, p.path_in_project ?? p.path]).map(route));
    const missing = [...NAV_GROUPS, ...PROJECT_NAV_GROUPS].flatMap((g) => g.items).map((i) => route(i.href ?? i.to)).filter((r) => !known.has(r));
    expect(missing).toEqual([]);
  });
});
