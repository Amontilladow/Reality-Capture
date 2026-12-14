import { buildNotificationEmail, buildRecordUrl } from './notification-email-templates';

describe('buildRecordUrl', () => {
  const pid = '11111111-1111-1111-1111-111111111111';
  const iid = '22222222-2222-2222-2222-222222222222';

  it('opens the exact issue inside its project', () => {
    expect(buildRecordUrl('https://m4os.com', 'issue', pid, iid)).toEqual({
      url: `https://m4os.com/projects/${pid}/issues?issueId=${iid}`,
      label: 'View Issue',
    });
  });

  it('tolerates a trailing slash on the configured address', () => {
    expect(buildRecordUrl('https://m4os.com/', 'issue', pid, iid)?.url).toBe(`https://m4os.com/projects/${pid}/issues?issueId=${iid}`);
  });

  it('gives no link for types without a direct page or without ids', () => {
    expect(buildRecordUrl('https://m4os.com', 'rfi', pid, iid)).toBeNull();
    expect(buildRecordUrl('https://m4os.com', 'issue', null, iid)).toBeNull();
    expect(buildRecordUrl('https://m4os.com', 'issue', pid, null)).toBeNull();
    expect(buildRecordUrl(undefined, 'issue', pid, iid)).toBeNull();
  });
});

describe('buildNotificationEmail with a link', () => {
  const base = { title: 'You were assigned to issue YBV-0007: Clash at L3', priority: 'high' as const, actionRequired: true, category: 'assignment' as const };
  const link = { url: 'https://m4os.com/projects/p/issues?issueId=i&x=1', label: 'View Issue' };

  it('puts a View Issue button and the plain address in the email and keeps the existing details', () => {
    const { subject, text, html } = buildNotificationEmail({ ...base, projectName: 'Yamm Beach Villas', link });
    expect(subject).toBe('[High priority] You were assigned to issue YBV-0007: Clash at L3');
    expect(text).toContain('You were assigned to issue YBV-0007: Clash at L3');
    expect(text).toContain('Project: Yamm Beach Villas');
    expect(text).toContain('assignment');
    expect(text).toContain(`View Issue: ${link.url}`);
    expect(html).toContain('>View Issue</a>');
    expect(html).toContain('href="https://m4os.com/projects/p/issues?issueId=i&amp;x=1"');
    expect(html).toContain('Yamm Beach Villas');
    expect(html).not.toContain('notification bell');
  });

  it('without a link, keeps the original hint', () => {
    const { text, html } = buildNotificationEmail(base);
    expect(text).toContain('notification bell');
    expect(html).toContain('notification bell');
  });
});
