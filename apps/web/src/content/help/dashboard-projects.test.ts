import { describe, expect, it } from 'vitest';
import { COMPANY_ROLES } from '@engineeringos/types';
import { dashboardProjectsArticles } from './dashboard-projects';
import { getArticle, getArticlesByCategory, getArticlesForRole, getRelatedArticles, searchHelpArticles } from './index';
import { HELP_CATEGORY_LABELS } from './types';

const articles = dashboardProjectsArticles;

describe('dashboard-projects help articles', () => {
  it('lists the expected articles in order, all in the dashboard-projects category', () => {
    expect(articles.map((a) => a.slug)).toEqual([
      'understanding-the-projects-page',
      'understanding-the-project-dashboard',
      'creating-a-project',
      'switching-between-projects',
      'editing-project-details',
      'archiving-a-project',
      'understanding-organization-slots'
    ]);
    for (const a of articles) expect(a.category).toBe('dashboard-projects');
    expect(HELP_CATEGORY_LABELS['dashboard-projects']).toBeTruthy();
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
    const inCategory = getArticlesByCategory('dashboard-projects').map((a) => a.slug);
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
    expect(articles.filter((a) => a.notYetAvailable).map((a) => a.slug)).toEqual([]);
  });

  it('gives every troubleshooting step a problem and a fix', () => {
    expect(articles.filter((a) => a.troubleshootingSteps?.length).map((a) => a.slug)).toEqual(['creating-a-project']);
    for (const a of articles) {
      for (const step of a.troubleshootingSteps ?? []) {
        expect(step.problem.trim().length).toBeGreaterThan(0);
        expect(step.fix.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it('tags role-specific guides only with real company roles, and shows them only to those roles', () => {
    const tagged = articles.filter((a) => a.roles?.companyRoles);
    expect(tagged.map((a) => [a.slug, a.roles!.companyRoles])).toEqual([['creating-a-project',['super_admin','company_admin']]]);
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
    const results = searchHelpArticles("Understanding the projects page".toUpperCase());
    const hit = results.find((r) => r.article.slug === 'understanding-the-projects-page');
    expect(hit?.matchedOn).toBe('title');
    expect(results[0].matchedOn).toBe('title');
  });
});
