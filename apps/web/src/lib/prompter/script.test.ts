import { describe, expect, it } from 'vitest';
import { formatClock, loadScripts, parseScript, readingSeconds, saveScripts, scriptsKey } from './script';

describe('parseScript', () => {
  it('recognises cues, headings, text and single gaps', () => {
    const lines = parseScript('# Intro\nHello there.\n\n\n[Pause: show RFI-0142]\nNext line.\n\n');
    expect(lines.map((l) => l.kind)).toEqual(['heading', 'text', 'gap', 'cue', 'text']);
    expect(lines[3].text).toBe('Pause: show RFI-0142');
  });
  it('handles Windows line endings and empty input', () => {
    expect(parseScript('a\r\nb')).toHaveLength(2);
    expect(parseScript('  \n \n')).toEqual([]);
  });
  it('does not treat a line with several bracket groups as one cue', () => {
    expect(parseScript('[Intro] welcome [Outro]')[0].kind).toBe('text');
  });
  it('does not treat brackets inside a sentence as a cue', () => {
    expect(parseScript('See drawing [A-12] for detail')[0].kind).toBe('text');
  });
});

describe('timing', () => {
  it('estimates reading time and formats it', () => {
    expect(readingSeconds(Array(150).fill('word').join(' '))).toBe(60);
    expect(readingSeconds(`[${Array(300).fill('note').join(' ')}]\n# Title\n${Array(149).fill('word').join(' ')}`)).toBe(60);
    expect(formatClock(125)).toBe('2:05');
    expect(formatClock(-3)).toBe('0:00');
  });
});

describe('saved scripts', () => {
  it('round-trips and ignores damaged data', () => {
    const store: Record<string, string> = {};
    const mem = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; } };
    expect(saveScripts('u1', [{ id: 'a', title: 'T', text: 'x', updatedAt: 1 }], mem)).toBe(true);
    expect(loadScripts('u1', mem)).toHaveLength(1);
    store[scriptsKey('u1')] = '{"not":"a list"}';
    expect(loadScripts('u1', mem)).toEqual([]);
    store[scriptsKey('u1')] = 'garbage';
    expect(loadScripts('u1', mem)).toEqual([]);
  });
  it('keeps entries with missing fields and long text', () => {
    const long = 'x'.repeat(70000);
    const mem = { getItem: () => JSON.stringify([{ id: 'a', title: 'T' }, { text: long }, 5]) };
    const out = loadScripts('u1', mem);
    expect(out).toHaveLength(2);
    expect(out[0].text).toBe('');
    expect(out[1].text).toHaveLength(70000);
    expect(out[1].title).toBe('Untitled script');
  });
  it('reports a failed save', () => {
    const broken = { setItem: () => { throw new Error('quota'); } };
    expect(saveScripts('u1', [], broken)).toBe(false);
  });
  it('keeps each user\'s scripts apart', () => {
    const store: Record<string, string> = {};
    const mem = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; } };
    saveScripts('alice', [{ id: 'a', title: 'Private', text: 'x', updatedAt: 1 }], mem);
    expect(loadScripts('bob', mem)).toEqual([]);
    expect(loadScripts('alice', mem)).toHaveLength(1);
  });
});
