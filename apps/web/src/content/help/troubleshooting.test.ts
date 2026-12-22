import { describe, expect, it } from 'vitest';
import { COMPANY_ROLES } from '@engineeringos/types';
import { troubleshootingArticles } from './troubleshooting';
import { getArticle, getArticlesByCategory, getArticlesForRole, getRelatedArticles, searchHelpArticles } from './index';
import { HELP_CATEGORY_LABELS } from './types';

const articles = troubleshootingArticles;

describe('troubleshooting help articles', () => {
  it('lists the expected articles in order, all in the troubleshooting category', () => {
    expect(articles.map((a) => a.slug)).toEqual([
      'trouble-unable-to-log-in',
      'trouble-project-not-visible',
      'trouble-access-denied',
      'trouble-missing-records',
      'trouble-floor-plan-not-loading',
      'trouble-upload-failed',
      'trouble-attachment-not-opening',
      'trouble-changes-not-saving',
      'trouble-notification-not-received',
      'trouble-email-connection-failed',
      'trouble-ai-assistant-not-responding',
      'trouble-cant-close-issue',
      'trouble-rfi-wont-submit',
      'trouble-unexpected-error'
    ]);
    for (const a of articles) expect(a.category).toBe('troubleshooting');
    expect(HELP_CATEGORY_LABELS['troubleshooting']).toBeTruthy();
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
    const inCategory = getArticlesByCategory('troubleshooting').map((a) => a.slug);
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
    expect(articles.filter((a) => a.troubleshootingSteps?.length).map((a) => a.slug)).toEqual(['trouble-unable-to-log-in','trouble-project-not-visible','trouble-access-denied','trouble-missing-records','trouble-floor-plan-not-loading','trouble-upload-failed','trouble-attachment-not-opening','trouble-changes-not-saving','trouble-notification-not-received','trouble-email-connection-failed','trouble-ai-assistant-not-responding','trouble-cant-close-issue','trouble-rfi-wont-submit','trouble-unexpected-error']);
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
    const results = searchHelpArticles("Unable to log in".toUpperCase());
    const hit = results.find((r) => r.article.slug === 'trouble-unable-to-log-in');
    expect(hit?.matchedOn).toBe('title');
    expect(results[0].matchedOn).toBe('title');
  });
});
