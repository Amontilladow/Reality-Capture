import type { CompanyRole } from '@engineeringos/types';
import type { HelpArticle, HelpCategoryKey } from './types';
import { HELP_CATEGORY_LABELS } from './types';
import { gettingStartedArticles } from './getting-started';
import { glossaryArticles } from './glossary';
import { faqArticles } from './faq';
import { troubleshootingArticles } from './troubleshooting';
import { floorPlansArticles } from './floor-plans-pinpoints';
import { issuesSnaggingArticles } from './issues-snagging';
import { rfiArticles } from './rfi';
import { drawingsDocumentsArticles } from './drawings-documents';
import { reportsProgressArticles } from './reports-progress';
import { notificationsEmailArticles } from './notifications-email';
import { aiAssistantArticles } from './ai-assistant';
import { userManagementArticles } from './user-management';
import { dashboardProjectsArticles } from './dashboard-projects';
import { siteDrawingHubArticles } from './site-drawing-hub';
import { realityCaptureArticles } from './reality-capture';
import { qaqcArticles } from './qaqc';
import { engineeringToolsArticles } from './engineering-tools';
import { myWorkspaceArticles } from './my-workspace';

export * from './types';

// Single source of truth for every article.
export const ALL_HELP_ARTICLES: HelpArticle[] = [
  ...gettingStartedArticles,
  ...glossaryArticles,
  ...faqArticles,
  ...troubleshootingArticles,
  ...dashboardProjectsArticles,
  ...siteDrawingHubArticles,
  ...realityCaptureArticles,
  ...qaqcArticles,
  ...engineeringToolsArticles,
  ...myWorkspaceArticles,
  ...floorPlansArticles,
  ...issuesSnaggingArticles,
  ...rfiArticles,
  ...drawingsDocumentsArticles,
  ...reportsProgressArticles,
  ...notificationsEmailArticles,
  ...aiAssistantArticles,
  ...userManagementArticles,
];

const ARTICLES_BY_SLUG = new Map(ALL_HELP_ARTICLES.map((a) => [a.slug, a]));

export function getArticle(slug: string): HelpArticle | undefined {
  return ARTICLES_BY_SLUG.get(slug);
}

export function getArticlesByCategory(category: HelpCategoryKey): HelpArticle[] {
  return ALL_HELP_ARTICLES.filter((a) => a.category === category);
}

export function getRelatedArticles(article: HelpArticle): HelpArticle[] {
  return (article.relatedSlugs ?? []).map(getArticle).filter((a): a is HelpArticle => Boolean(a));
}

// Articles tagged for a specific company role, plus every untagged
// article (relevant to everyone). Project-role tagging works the same
// way via article.roles?.projectRoles, applied the same way by the
// caller; kept as a single filter function below rather than two
// near-identical ones.
export function getArticlesForRole(companyRole: CompanyRole | undefined): HelpArticle[] {
  if (!companyRole) return ALL_HELP_ARTICLES;
  return ALL_HELP_ARTICLES.filter((a) => !a.roles?.companyRoles || a.roles.companyRoles.includes(companyRole));
}

// Local, in-memory search; deliberately not a backend call or a paid
// search provider (brief: "start with local or backend search using the
// existing architecture"). Help content contains no project data and no
// confidential information, so there is nothing here that needs
// server-side access control; matching the content to a query can
// happen entirely in the browser. Matches title, summary, keywords, and
// category label as substrings (case-insensitive): simple, predictable,
// and correct for a corpus of this size (tens, not thousands, of
// articles).
export interface HelpSearchResult {
  article: HelpArticle;
  // Which field matched, for lightweight result context; the result order
  // is title first, then keyword, summary, category, then body text.
  matchedOn: 'title' | 'keyword' | 'summary' | 'category' | 'content';
}

// Every word of the query must appear somewhere in the article (feature
// name, module, task wording, keywords or body), so "register drawing"
// finds the tutorial that says "Registering a single drawing" and "upload
// ifc" finds the BIM upload tutorial.
function articleBody(a: HelpArticle): string {
  return [
    a.whatItDoes, a.whenToUse, ...(a.steps ?? []), ...(a.prerequisites ?? []), ...(a.infoToEnter ?? []),
    a.practicalExample, ...(a.commonMistakes ?? []),
  ].filter(Boolean).join(' ').toLowerCase();
}

export function searchHelpArticles(rawQuery: string): HelpSearchResult[] {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return [];
  const words = query.split(/\s+/).filter(Boolean);
  const ranked: Record<HelpSearchResult['matchedOn'], HelpSearchResult[]> = { title: [], keyword: [], summary: [], category: [], content: [] };

  for (const article of ALL_HELP_ARTICLES) {
    const title = article.title.toLowerCase();
    const keywords = (article.keywords ?? []).join(' ').toLowerCase();
    const summary = article.summary.toLowerCase();
    const category = HELP_CATEGORY_LABELS[article.category].toLowerCase();
    const all = `${title} ${keywords} ${summary} ${category} ${articleBody(article)}`;
    if (!words.every((w) => all.includes(w))) continue;
    if (title.includes(query)) ranked.title.push({ article, matchedOn: 'title' });
    else if (keywords.includes(query)) ranked.keyword.push({ article, matchedOn: 'keyword' });
    else if (summary.includes(query)) ranked.summary.push({ article, matchedOn: 'summary' });
    else if (category.includes(query)) ranked.category.push({ article, matchedOn: 'category' });
    else ranked.content.push({ article, matchedOn: 'content' });
  }
  return [...ranked.title, ...ranked.keyword, ...ranked.summary, ...ranked.category, ...ranked.content];
}
