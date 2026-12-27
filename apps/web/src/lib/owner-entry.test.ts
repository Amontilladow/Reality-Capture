import { describe, expect, it } from 'vitest';
import { configuredOwnerEntryHost, isOwnerEntryHost, ownerEntryTarget, OWNER_HOME } from './owner-entry';

describe('personal entry point (moe.m4os.com)', () => {
  it('is off unless a bare host name is configured', () => {
    expect(configuredOwnerEntryHost(undefined)).toBeNull();
    expect(configuredOwnerEntryHost('')).toBeNull();
    expect(configuredOwnerEntryHost('https://moe.m4os.com')).toBeNull();
    expect(configuredOwnerEntryHost('*.m4os.com')).toBeNull();
    expect(configuredOwnerEntryHost(' Moe.M4OS.com ')).toBe('moe.m4os.com');
  });

  it('matches only the configured host exactly', () => {
    expect(isOwnerEntryHost('moe.m4os.com', 'moe.m4os.com')).toBe(true);
    expect(isOwnerEntryHost('MOE.m4os.com', 'moe.m4os.com')).toBe(true);
    expect(isOwnerEntryHost('www.m4os.com', 'moe.m4os.com')).toBe(false);
    expect(isOwnerEntryHost('moe.m4os.com.evil.test', 'moe.m4os.com')).toBe(false);
    expect(isOwnerEntryHost('moe.m4os.com', null)).toBe(false);
  });

  it('uses the normal sign-in, then sends only the owner to the owner area', () => {
    expect(ownerEntryTarget(false, undefined)).toEqual({ kind: 'login', from: OWNER_HOME });
    expect(ownerEntryTarget(true, undefined)).toEqual({ kind: 'wait' });
    expect(ownerEntryTarget(true, true)).toEqual({ kind: 'owner-home' });
    // Anyone else who signs in on the personal host gets their usual projects page: no separate account or area.
    expect(ownerEntryTarget(true, false)).toEqual({ kind: 'projects' });
  });
});
