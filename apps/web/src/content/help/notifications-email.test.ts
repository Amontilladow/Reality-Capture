import { describe, expect, it } from 'vitest';
import { COMPANY_ROLES } from '@engineeringos/types';
import { notificationsEmailArticles } from './notifications-email';
import { getArticle, getArticlesByCategory, getArticlesForRole, getRelatedArticles, searchHelpArticles } from './index';
import { HELP_CATEGORY_LABELS } from './types';

const articles = notificationsEmailArticles;

describe('notifications-email help articles', () => {
  it('lists the expected articles in order, all in the notifications-email category', () => {
    expect(articles.map((a) => a.slug)).toEqual([
      'opening-a-notification',
      'managing-notification-preferences',
      'connecting-outlook',
      'connecting-gmail',
      'sending-project-emails',
      'understanding-email-history',
      'disconnecting-an-email-account',
      'troubleshooting-email-authorization'
    ]);
    for (const a of articles) expect(a.category).toBe('notifications-email');
    expect(HELP_CATEGORY_LABELS['notifications-email']).toBeTruthy();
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
    const inCategory = getArticlesByCategory('notifications-email').map((a) => a.slug);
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
    expect(articles.filter((a) => a.notYetAvailable).map((a) => a.slug)).toEqual(['managing-notification-preferences']);
  });

  it('gives every troubleshooting step a problem and a fix', () => {
    expect(articles.filter((a) => a.troubleshootingSteps?.length).map((a) => a.slug)).toEqual(['connecting-outlook','troubleshooting-email-authorization']);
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
    const results = searchHelpArticles("Opening a notification".toUpperCase());
    const hit = results.find((r) => r.article.slug === 'opening-a-notification');
    expect(hit?.matchedOn).toBe('title');
    expect(results[0].matchedOn).toBe('title');
  });
});
