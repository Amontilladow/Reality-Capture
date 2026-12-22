import { describe, expect, it } from 'vitest';
import { COMPANY_ROLES } from '@engineeringos/types';
import { userManagementArticles } from './user-management';
import { getArticle, getArticlesByCategory, getArticlesForRole, getRelatedArticles, searchHelpArticles } from './index';
import { HELP_CATEGORY_LABELS } from './types';

const articles = userManagementArticles;

describe('user-management help articles', () => {
  it('lists the expected articles in order, all in the user-management category', () => {
    expect(articles.map((a) => a.slug)).toEqual([
      'understanding-user-permissions',
      'understanding-organization-access',
      'understanding-project-access',
      'inviting-users',
      'managing-user-roles',
      'understanding-site-role-restrictions',
      'reporting-unauthorized-access',
      'account-security-best-practices'
    ]);
    for (const a of articles) expect(a.category).toBe('user-management');
    expect(HELP_CATEGORY_LABELS['user-management']).toBeTruthy();
  });

  it('gives every article a unique kebab-case slug and a non-empty title and summary', () => {
    const slugs = articles.map((a) => a.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const a of articles) {
      expect(a.slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(a.title.trim().length).toBeGreaterThan(2);
      expect(a.summary.trim().length).toBeGreaterThan(5);
    }
  });

  it('is registered in the Help Centre index and grouped under its category', () => {
    for (const a of articles) expect(getArticle(a.slug)).toBe(a);
    const inCategory = getArticlesByCategory('user-management').map((a) => a.slug);
    for (const a of articles) expect(inCategory).toContain(a.slug);
  });

  it('only links to related articles that exist and never to itself', () => {
    for (const a of articles) {
      const related = getRelatedArticles(a);
      expect(related.map((r) => r.slug)).toEqual(a.relatedSlugs ?? []);
      expect(a.relatedSlugs ?? []).not.toContain(a.slug);
    }
  });

  it('keeps list fields free of empty entries', () => {
    for (const a of articles) {
      for (const list of [a.steps, a.infoToEnter, a.prerequisites, a.commonMistakes, a.keywords]) {
        for (const item of list ?? []) expect(item.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it('marks only the unbuilt features as Not Yet Available', () => {
    expect(articles.filter((a) => a.notYetAvailable).map((a) => a.slug)).toEqual(['reporting-unauthorized-access']);
  });

  it('gives every troubleshooting step a problem and a fix', () => {
    expect(articles.filter((a) => a.troubleshootingSteps?.length).map((a) => a.slug)).toEqual([]);
    for (const a of articles) {
      for (const step of a.troubleshootingSteps ?? []) {
        expect(step.problem.trim().length).toBeGreaterThan(0);
        expect(step.fix.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it('tags role-specific guides only with real company roles, and shows them only to those roles', () => {
    const tagged = articles.filter((a) => a.roles?.companyRoles);
    expect(tagged.map((a) => [a.slug, a.roles!.companyRoles])).toEqual([['inviting-users',['super_admin','company_admin','engineering_manager','bim_manager','project_manager']],['managing-user-roles',['super_admin']],['understanding-site-role-restrictions',['construction_manager','project_engineer']]]);
    for (const a of tagged) {
      for (const role of a.roles!.companyRoles!) {
        expect(COMPANY_ROLES).toContain(role);
        expect(getArticlesForRole(role)).toContain(a);
      }
      const outsider = COMPANY_ROLES.find((r) => !a.roles!.companyRoles!.includes(r))!;
      expect(getArticlesForRole(outsider)).not.toContain(a);
    }
  });

  it('can be found by searching for an article title', () => {
    const results = searchHelpArticles("Understanding user permissions".toUpperCase());
    const hit = results.find((r) => r.article.slug === 'understanding-user-permissions');
    expect(hit?.matchedOn).toBe('title');
    expect(results[0].matchedOn).toBe('title');
  });
});
