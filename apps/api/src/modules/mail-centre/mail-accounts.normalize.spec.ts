import { normalizeConfig } from './mail-accounts.service';

describe('normalizeConfig', () => {
  const cfg = { imapHost: 'imap.gmail.com', imapPort: 993, smtpHost: 'smtp.gmail.com', smtpPort: 465, username: 'a@gmail.com' };
  it('returns an object as is', () => expect(normalizeConfig(cfg)).toEqual(cfg));
  it('parses the legacy double-encoded string form', () => expect(normalizeConfig(JSON.stringify(cfg))).toEqual(cfg));
  it('maps null and undefined to null', () => { expect(normalizeConfig(null)).toBeNull(); expect(normalizeConfig(undefined)).toBeNull(); });
  it('maps an unparseable string to null instead of throwing', () => expect(normalizeConfig('not json')).toBeNull());
});
