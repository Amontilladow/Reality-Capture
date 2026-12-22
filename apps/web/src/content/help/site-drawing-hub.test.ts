import { describe, expect, it } from 'vitest';
import { COMPANY_ROLES } from '@engineeringos/types';
import { siteDrawingHubArticles } from './site-drawing-hub';
import { getArticle, getArticlesByCategory, getArticlesForRole, getRelatedArticles, searchHelpArticles } from './index';
import { HELP_CATEGORY_LABELS } from './types';

const articles = siteDrawingHubArticles;

describe('site-drawing-hub help articles', () => {
  it('lists the expected articles in order, all in the site-drawing-hub category', () => {
    expect(articles.map((a) => a.slug)).toEqual([
      'understanding-the-site-drawing-hub',
      'registering-a-drawing',
      'importing-a-drawing-package',
      'reviewing-flagged-imports',
      'understanding-drawing-status-and-revisions',
      'opening-a-drawing-and-checking-revisions',
      'working-with-drawings-offline',
      'filtering-and-exporting-the-register',
      'connecting-sharepoint-to-the-site-drawing-hub'
    ]);
    for (const a of articles) expect(a.category).toBe('site-drawing-hub');
    expect(HELP_CATEGORY_LABELS['site-drawing-hub']).toBeTruthy();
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
    const inCategory = getArticlesByCategory('site-drawing-hub').map((a) => a.slug);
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
    expect(articles.filter((a) => a.troubleshootingSteps?.length).map((a) => a.slug)).toEqual(['understanding-the-site-drawing-hub','registering-a-drawing','importing-a-drawing-package','opening-a-drawing-and-checking-revisions','connecting-sharepoint-to-the-site-drawing-hub']);
    for (const a of articles) {
      for (const step of a.troubleshootingSteps ?? []) {
        expect(step.problem.trim().length).toBeGreaterThan(0);
        expect(step.fix.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it('is shown to every role because none of its articles is role-specific', () => {
    for (const a of articles) {
      expect(a.roles).toBeUndefined();
      expect(getArticlesForRole(COMPANY_ROLES[0])).toContain(a);
      expect(getArticlesForRole(undefined)).toContain(a);
    }
  });

  it('can be found by searching for an article title', () => {
    const results = searchHelpArticles("Understanding the Site Drawing Hub".toUpperCase());
    const hit = results.find((r) => r.article.slug === 'understanding-the-site-drawing-hub');
    expect(hit?.matchedOn).toBe('title');
    expect(results[0].matchedOn).toBe('title');
  });
});
