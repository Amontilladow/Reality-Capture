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

  it('opens the exact record for every type that has a page, matching the in-app bell', () => {
    const f = 'https://m4os.com';
    const cases: Array<[string, string, string]> = [
      ['rfi', `/projects/${pid}/rfis/${iid}`, 'View RFI'],
      ['snag_item', `/projects/${pid}/snagging?snagId=${iid}`, 'View Snag'],
      ['submittal', `/projects/${pid}/submittals`, 'View Submittal'],
      ['site_drawing', `/projects/${pid}/site-drawings?drawing=${iid}`, 'View Drawing'],
      ['site_drawing_import_batch', `/projects/${pid}/site-drawings`, 'View Drawing Register'],
    ];
    for (const [type, path, label] of cases) expect(buildRecordUrl(f, type, pid, iid)).toEqual({ url: f + path, label });
  });

  it('opens a QA/QC record on its own page once its type is known, otherwise on the QA/QC list', () => {
    expect(buildRecordUrl('https://m4os.com', 'qaqc_record', pid, iid, 'ncr')).toEqual({ url: `https://m4os.com/projects/${pid}/qaqc/ncr/${iid}`, label: 'View QA/QC Record' });
    expect(buildRecordUrl('https://m4os.com', 'qaqc_record', pid, iid)?.url).toBe(`https://m4os.com/projects/${pid}/qaqc`);
  });

  it('opens tasks and requests without needing a project', () => {
    expect(buildRecordUrl('https://m4os.com', 'user_task', null, iid)).toEqual({ url: `https://m4os.com/projects/my-tasks?task=${iid}`, label: 'View Task' });
    expect(buildRecordUrl('https://m4os.com', 'request', null, iid)).toEqual({ url: `https://m4os.com/projects/requests?id=${iid}`, label: 'View Request' });
  });

  it('every email still gets a link: unknown types, missing ids and project-less records fall back to the Notifications page', () => {
    const fallback = { url: 'https://m4os.com/notifications', label: 'Open Notifications' };
    expect(buildRecordUrl('https://m4os.com', 'something_new', pid, iid)).toEqual(fallback);
    expect(buildRecordUrl('https://m4os.com', null, null, null)).toEqual(fallback);
    expect(buildRecordUrl('https://m4os.com', 'issue', null, iid)).toEqual(fallback);
    expect(buildRecordUrl('https://m4os.com', 'rfi', pid, null)).toEqual(fallback);
  });

  it('gives no link only when the frontend address is not configured', () => {
    expect(buildRecordUrl(undefined, 'issue', pid, iid)).toBeNull();
  });

  it('never lets a hostile id change the address', () => {
    const r = buildRecordUrl('https://m4os.com', 'rfi', pid, 'x/../../evil?a=<b>')!;
    expect(r.url).not.toMatch(/[<>"' ]/);
    expect(r.url.startsWith('https://m4os.com/projects/')).toBe(true);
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
