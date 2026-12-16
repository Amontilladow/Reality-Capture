import { describe, expect, it } from 'vitest';
import { loadHosts, normaliseHostUrl, saveHosts } from './hosts';

const memory = () => {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
};

describe('normaliseHostUrl', () => {
  it('adds https and keeps ports', () => {
    expect(normaliseHostUrl('office-pc.tail1234.ts.net:7443')).toBe('https://office-pc.tail1234.ts.net:7443/');
  });
  it('accepts a LAN http address', () => {
    expect(normaliseHostUrl('http://192.168.1.20:8080')).toBe('http://192.168.1.20:8080/');
  });
  it('rejects other schemes, credentials and empty text', () => {
    expect(normaliseHostUrl('javascript:alert(1)')).toBeNull();
    expect(normaliseHostUrl('data:text/html,x')).toBeNull();
    expect(normaliseHostUrl('https://user:pw@host.example')).toBeNull();
    expect(normaliseHostUrl('   ')).toBeNull();
  });
});

describe('saved hosts', () => {
  it('round-trips per user', () => {
    const s = memory();
    expect(saveHosts('u1', [{ id: 'a', name: 'Office', url: 'https://pc.ts.net/' }], s)).toBe(true);
    expect(loadHosts('u1', s)).toEqual([{ id: 'a', name: 'Office', url: 'https://pc.ts.net/' }]);
    expect(loadHosts('u2', s)).toEqual([]);
  });
  it('drops an unsafe stored address', () => {
    const s = memory();
    s.setItem('m4os.remote-desktop.hosts.u1', JSON.stringify([{ id: 'x', name: 'Bad', url: 'javascript:alert(1)' }, { id: 'y', name: 'Ok', url: 'https://ok.ts.net' }]));
    expect(loadHosts('u1', s).map((h) => h.id)).toEqual(['y']);
  });
});
