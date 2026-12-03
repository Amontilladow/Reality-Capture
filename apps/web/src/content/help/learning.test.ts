import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { ALL_HELP_ARTICLES, HELP_CATEGORIES, HELP_CATEGORY_LABELS, getArticle, searchHelpArticles } from './index';
import { LEARNING_PATH, getDifficulty, readingMinutes } from './learning';
import { TASK_VIDEOS, VIDEO_CHAPTERS, getTaskVideo } from './video';

const SCREENS = path.resolve(__dirname, '../../../public/learning/screens');

describe('Learning Center content integrity', () => {
  it('has unique slugs', () => {
    const slugs = ALL_HELP_ARTICLES.map((a) => a.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it('puts every article in a known category with a label', () => {
    for (const a of ALL_HELP_ARTICLES) {
      expect(HELP_CATEGORIES).toContain(a.category);
      expect(HELP_CATEGORY_LABELS[a.category]).toBeTruthy();
    }
  });

  it('only links to articles that exist', () => {
    const broken: string[] = [];
    for (const a of ALL_HELP_ARTICLES) for (const r of a.relatedSlugs ?? []) if (!getArticle(r)) broken.push(`${a.slug} -> ${r}`);
    expect(broken).toEqual([]);
  });

  it('has a learning path made only of existing articles', () => {
    for (const step of LEARNING_PATH) for (const slug of step.slugs) expect(getArticle(slug), slug).toBeDefined();
  });

  it('references only screenshot files that exist in public/learning/screens', () => {
    for (const a of ALL_HELP_ARTICLES) for (const s of a.screenshots ?? []) {
      expect(fs.existsSync(path.join(SCREENS, s.file)), `${a.slug}: ${s.file}`).toBe(true);
      expect(s.alt.length).toBeGreaterThan(5);
    }
  });

  it('only points at video chapters that exist', () => {
    const ids = new Set(VIDEO_CHAPTERS.map((c) => c.id));
    for (const a of ALL_HELP_ARTICLES) if (a.videoChapter && ids.size) expect(ids.has(a.videoChapter), `${a.slug}: ${a.videoChapter}`).toBe(true);
  });

  it('gives every article a level and a reading time', () => {
    for (const a of ALL_HELP_ARTICLES) {
      expect(['beginner', 'intermediate']).toContain(getDifficulty(a));
      expect(readingMinutes(a)).toBeGreaterThanOrEqual(1);
    }
  });
});

describe('Learning Center search', () => {
  it('finds a tutorial by feature name', () => {
    expect(searchHelpArticles('site drawing hub').some((r) => r.article.slug === 'understanding-the-site-drawing-hub')).toBe(true);
  });
  it('finds a tutorial by task wording across words', () => {
    expect(searchHelpArticles('upload ifc').some((r) => r.article.slug === 'uploading-a-bim-model')).toBe(true);
  });
  it('finds QA/QC records by abbreviation', () => {
    expect(searchHelpArticles('ncr').some((r) => r.article.category === 'qaqc')).toBe(true);
  });
  it('returns nothing for an empty query and for nonsense', () => {
    expect(searchHelpArticles('   ')).toEqual([]);
    expect(searchHelpArticles('zzzxqv')).toEqual([]);
  });

  it('task videos point to real tutorials and real files', () => {
    const pub = path.resolve(__dirname, '../../../public');
    for (const t of TASK_VIDEOS) {
      for (const slug of t.articleSlugs) expect(getArticle(slug), `${t.id}: ${slug}`).toBeTruthy();
      for (const f of [t.src, t.captions, t.poster]) expect(fs.existsSync(path.join(pub, f)), f).toBe(true);
      expect(t.durationSeconds).toBeGreaterThan(30);
      expect(getTaskVideo(t.articleSlugs[0])?.id).toBe(t.id);
    }
  });
});
