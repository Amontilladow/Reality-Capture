import { signOAuthStatePayload, verifyOAuthStatePayload } from './signed-oauth-state';
import { signEmailOAuthState } from '../../modules/email-sending/oauth-state.util';
import { signMailState } from '../../modules/mail-centre/mail-oauth-state.util';
import { signOAuthState, verifyOAuthState } from '../../modules/workforce/calendar-integration/oauth-state.util';

const secret = 'shared-secret';

describe('signed OAuth state', () => {
  it('round-trips the fields for the same purpose', () => {
    const state = signOAuthStatePayload(secret, 'p', { companyId: 'c1', userId: 'u1' });
    expect(verifyOAuthStatePayload(secret, state, 'p')).toMatchObject({ companyId: 'c1', userId: 'u1', purpose: 'p' });
  });

  it('refuses a state minted for another purpose', () => {
    const state = signOAuthStatePayload(secret, 'a', { companyId: 'c1' });
    expect(() => verifyOAuthStatePayload(secret, state, 'b')).toThrow('different purpose');
  });

  it('refuses a tampered payload', () => {
    const state = signOAuthStatePayload(secret, 'p', { companyId: 'c1' });
    const [, sig] = state.split('.');
    const forged = Buffer.from(JSON.stringify({ companyId: 'c2', purpose: 'p', issuedAt: Date.now() })).toString('base64url');
    expect(() => verifyOAuthStatePayload(secret, `${forged}.${sig}`, 'p')).toThrow('Invalid OAuth state signature');
  });

  // The three integrations share JWT_ACCESS_SECRET. Before the purpose was
  // bound everywhere, an email-integration or mail state verified as a calendar one.
  it('does not let an email or mail state complete a calendar connection', () => {
    expect(() => verifyOAuthState(secret, signEmailOAuthState(secret, 'c1', 'u1', 'google'))).toThrow();
    expect(() => verifyOAuthState(secret, signMailState(secret, 'c1', 'u1'))).toThrow();
    expect(verifyOAuthState(secret, signOAuthState(secret, 'c1', 'u1', 'google_calendar'))).toMatchObject({ companyId: 'c1' });
  });
});
