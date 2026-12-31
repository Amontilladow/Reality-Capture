import emailConfig from './email.config';

describe('email config', () => {
  const saved = { ...process.env };
  afterEach(() => { process.env = { ...saved }; });

  it('leaves SMTP unconfigured by default, on port 587, with the contact inbox default', () => {
    for (const v of ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM', 'CONTACT_TO', 'OWNER_CONTACT_TO']) delete process.env[v];
    expect(emailConfig()).toEqual({ smtpHost: '', smtpPort: 587, smtpUser: '', smtpPassword: '', smtpFrom: '', contactTo: 'mail@m4os.com', ownerContactTo: '' });
  });

  it('reads the generic SMTP variables and parses the port', () => {
    Object.assign(process.env, { SMTP_HOST: 'smtp.example', SMTP_PORT: '465', SMTP_USER: 'u', SMTP_PASSWORD: 'p', SMTP_FROM: 'no-reply@example', CONTACT_TO: 'sales@example', OWNER_CONTACT_TO: 'a@example, b@example' });
    expect(emailConfig()).toEqual({ smtpHost: 'smtp.example', smtpPort: 465, smtpUser: 'u', smtpPassword: 'p', smtpFrom: 'no-reply@example', contactTo: 'sales@example', ownerContactTo: 'a@example, b@example' });
  });
});
