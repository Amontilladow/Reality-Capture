import { emptyOwnerProfile, normaliseOwnerProfile, toPublicOwnerProfile } from '@engineeringos/types';
import { FUTURE_UPDATES } from '../future-updates/future-updates.registry';

// Personal website at moe.m4os.com (owner's spec, 27 Dec 2026). The repository is public, so no personal career
// fact is kept here: the owner's starting draft is a private file he loads in his own preview.

describe('Personal website: content rules', () => {
  it('rows saved before the personal website existed get an empty personal block', () => {
    const { personalSite: _p, ...old } = emptyOwnerProfile();
    expect(normaliseOwnerProfile(old).personalSite.portfolio).toEqual([]);
    expect(normaliseOwnerProfile(old).personalSite.executiveSummary).toBe('');
  });

  it('the public view keeps only authorised portfolio items, without internal id or flag', () => {
    const content = {
      ...emptyOwnerProfile(),
      personalSite: {
        portfolio: [
          { id: 'a', title: 'Public project', authorised: true, summary: 'ok' },
          { id: 'b', title: 'Confidential project', authorised: false },
          { id: 'c', title: 'Unflagged project' },
        ],
      },
    };
    const pub = toPublicOwnerProfile(content, { hasPhoto: false, hasCv: false, publishedAt: null });
    expect(pub.personalSite.portfolio.map((p) => p.title)).toEqual(['Public project']);
    expect(pub.personalSite.portfolio[0]).not.toHaveProperty('id');
    expect(pub.personalSite.portfolio[0]).not.toHaveProperty('authorised');
  });

  it('drops unknown keys and caps SEO text to search-result lengths', () => {
    const c = normaliseOwnerProfile({ personalSite: { seoTitle: 'x'.repeat(200), seoDescription: 'y'.repeat(400), adminToken: 'leak' } });
    expect(c.personalSite.seoTitle).toHaveLength(70);
    expect(c.personalSite.seoDescription).toHaveLength(170);
    expect(JSON.stringify(c)).not.toContain('leak');
  });
});

describe('Personal website: Future updates entry', () => {
  it('is listed, held, and costs nothing', () => {
    const f = FUTURE_UPDATES.find((x) => x.id === 'personal-website')!;
    expect(f).toBeDefined();
    expect(f.status).toBe('held');
    expect(f.migrations).toEqual([141]);
    expect(f.cost).toMatch(/None expected/);
  });
});
