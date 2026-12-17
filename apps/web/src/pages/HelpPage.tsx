import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PageHeader } from '../components/layout/PageHeader';
import { ArticleView } from '../components/help/ArticleView';
import { ArticleCard } from '../components/help/ArticleCard';
import { HelpVideoPlayer, type HelpVideoHandle } from '../components/help/HelpVideoPlayer';
import { getArticleSectionTitles, slugifySectionTitle } from '../components/help/article-sections';
import {
  ALL_HELP_ARTICLES, HELP_CATEGORIES, HELP_CATEGORY_LABELS,
  getArticle, getArticlesByCategory, getRelatedArticles, searchHelpArticles,
  type HelpArticle, type HelpCategoryKey,
} from '../content/help';
import { LEARNING_PATH, getDifficulty } from '../content/help/learning';
import { INTRO_VIDEO, TASK_VIDEOS, VIDEO_CHAPTERS, formatDuration } from '../content/help/video';
import { ROLE_GUIDE_SLUGS } from '../content/help/role-guides';
import { COMPANY_ROLE_LABELS } from '../lib/constants/issue-constants';
import { useLearningProgress } from '../lib/learning-progress';
import { useAuthStore } from '../store/auth.store';
import { setOnboardingCompleted } from '../lib/api/users.api';

// Learning Center: the landing view (no article, category or role guide
// selected) is the welcome page with the walkthrough video and a learning
// path. Everything else (categories, articles, role guides, search) keeps
// the URL contract the Help Centre already had: ?article=<slug> and
// ?category=<key>, so existing links to articles keep working.
export default function HelpPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [query, setQuery] = useState('');
  const [showRoleGuide, setShowRoleGuide] = useState(false);
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const companyRole = user?.companyRole;
  const { completed, recent, toggleCompleted, markViewed } = useLearningProgress(user?.id);
  const videoRef = useRef<HelpVideoHandle>(null);

  function restartOnboarding() {
    if (!user) return;
    setUser({ ...user, onboardingCompleted: false });
    setOnboardingCompleted(user.id, false).catch(() => {
      // Best-effort: the restart already took effect locally for this session.
    });
  }

  const activeSlug = searchParams.get('article');
  const categoryParam = searchParams.get('category') as HelpCategoryKey | null;
  const activeCategory: HelpCategoryKey | null = categoryParam && HELP_CATEGORIES.includes(categoryParam) ? categoryParam : null;
  const activeArticle = activeSlug ? getArticle(activeSlug) : undefined;
  const isLanding = !activeArticle && !activeCategory && !showRoleGuide;

  useEffect(() => {
    if (activeArticle) markViewed(activeArticle.slug);
  }, [activeArticle, markViewed]);

  // ?chapter=<id> (from the "Watch" badge on an article) lands on the video at that chapter.
  const chapterParam = searchParams.get('chapter');
  useEffect(() => {
    if (!isLanding || !chapterParam) return;
    const chapter = VIDEO_CHAPTERS.find((c) => c.id === chapterParam);
    if (!chapter) return;
    const t = setTimeout(() => videoRef.current?.seekTo(chapter.start), 300);
    return () => clearTimeout(t);
  }, [isLanding, chapterParam]);

  function openArticle(slug: string) {
    setQuery('');
    setShowRoleGuide(false);
    setSearchParams({ article: slug });
  }
  function openCategory(category: HelpCategoryKey) {
    setQuery('');
    setShowRoleGuide(false);
    setSearchParams({ category });
  }
  function openLanding() {
    setQuery('');
    setShowRoleGuide(false);
    setSearchParams({});
  }
  function openRoleGuide() {
    setQuery('');
    setSearchParams({});
    setShowRoleGuide(true);
  }
  function watchChapter(chapterId: string) {
    setShowRoleGuide(false);
    setSearchParams({ chapter: chapterId });
  }

  const roleGuideArticles: HelpArticle[] = companyRole
    ? ROLE_GUIDE_SLUGS[companyRole].map(getArticle).filter((a): a is HelpArticle => Boolean(a))
    : [];

  const searchResults = query.trim() ? searchHelpArticles(query) : [];
  const categoryArticles = activeCategory ? getArticlesByCategory(activeCategory) : [];
  const sectionTitles = activeArticle ? getArticleSectionTitles(activeArticle) : [];
  const relatedTips = activeArticle?.commonMistakes ?? [];

  // Previous / next follow the article's own category order.
  const siblings = activeArticle ? getArticlesByCategory(activeArticle.category) : [];
  const siblingIndex = activeArticle ? siblings.findIndex((a) => a.slug === activeArticle.slug) : -1;
  const previous = siblingIndex > 0 ? siblings[siblingIndex - 1] : undefined;
  const next = siblingIndex >= 0 && siblingIndex < siblings.length - 1 ? siblings[siblingIndex + 1] : undefined;

  return (
    <>
      <PageHeader eyebrow="Workspace" title="Help & training" subtitle="Learning Center: tutorials, the product walkthrough video and troubleshooting." />

      <div className="p-4 sm:p-6 space-y-4 max-w-[96rem] mx-auto w-full">
        <div className="relative max-w-md">
          <input
            type="search"
            className="field-input w-full"
            placeholder="Search by feature, module, task or keyword: RFI, BIM, drawing, NCR…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search the Learning Center"
          />
        </div>

        {query.trim() ? (
          <SearchResultsPanel query={query} results={searchResults} completed={completed} onOpenArticle={openArticle} />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-[220px_1fr_260px] gap-6">
            <nav aria-label="Help categories" className="space-y-0">
              <button
                onClick={openLanding}
                aria-current={isLanding ? 'true' : undefined}
                className={`w-full text-left px-4 py-2 rounded text-sm font-medium transition-colors mb-2 ${
                  isLanding ? 'bg-signal text-on-signal' : 'text-ink-200 hover:bg-base-700'
                }`}
              >
                Learning Center home
              </button>
              {companyRole && (
                <button
                  onClick={openRoleGuide}
                  aria-current={!activeSlug && showRoleGuide ? 'true' : undefined}
                  className={`w-full text-left px-4 py-2 rounded text-sm font-medium transition-colors mb-2 border ${
                    !activeSlug && showRoleGuide
                      ? 'bg-signal text-on-signal border-signal'
                      : 'text-ink-200 border-base-700 hover:bg-base-700'
                  }`}
                >
                  For My Role
                  <span className="block text-xs font-normal text-ink-500">{COMPANY_ROLE_LABELS[companyRole]}</span>
                </button>
              )}
              {HELP_CATEGORIES.map((key) => (
                <button
                  key={key}
                  onClick={() => openCategory(key)}
                  aria-current={!activeSlug && !showRoleGuide && key === activeCategory ? 'true' : undefined}
                  className={`w-full text-left px-4 py-2 rounded text-sm transition-colors ${
                    !activeSlug && !showRoleGuide && key === activeCategory ? 'bg-signal text-on-signal' : 'text-ink-300 hover:bg-base-700'
                  }`}
                >
                  {HELP_CATEGORY_LABELS[key]}
                </button>
              ))}
              {user && (
                <button
                  onClick={restartOnboarding}
                  className="w-full text-left px-4 py-2 rounded text-xs text-ink-500 hover:text-ink-100 hover:bg-base-700 mt-2"
                >
                  Restart onboarding tour
                </button>
              )}
            </nav>

            <div className="min-w-0">
              {isLanding ? (
                <LearningCenterHome
                  videoRef={videoRef}
                  completed={completed}
                  recent={recent}
                  onOpenArticle={openArticle}
                  onOpenCategory={openCategory}
                />
              ) : (
                <div className="panel tick-frame p-6 min-w-0">
                  {activeArticle ? (
                    <ArticleView
                      article={activeArticle}
                      onOpenArticle={openArticle}
                      completed={completed.includes(activeArticle.slug)}
                      onToggleCompleted={toggleCompleted}
                      previous={previous}
                      next={next}
                      onBackToLearningCenter={openLanding}
                      onWatchChapter={watchChapter}
                    />
                  ) : showRoleGuide && companyRole ? (
                    <RoleGuideList roleLabel={COMPANY_ROLE_LABELS[companyRole]} articles={roleGuideArticles} completed={completed} onOpenArticle={openArticle} />
                  ) : activeCategory ? (
                    <CategoryArticleList category={activeCategory} articles={categoryArticles} completed={completed} onOpenArticle={openArticle} />
                  ) : null}
                </div>
              )}
            </div>

            <aside className="space-y-6">
              {activeArticle && sectionTitles.length > 1 && (
                <div>
                  <div className="field-label mb-2">On this page</div>
                  <ul className="space-y-2 text-sm">
                    {sectionTitles.map((title) => (
                      <li key={title}>
                        <a href={`#${slugifySectionTitle(title)}`} className="text-ink-300 hover:text-blueprint">{title}</a>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {activeArticle && getRelatedArticles(activeArticle).length > 0 && (
                <div>
                  <div className="field-label mb-2">Related tutorials</div>
                  <ul className="space-y-2 text-sm">
                    {getRelatedArticles(activeArticle).map((r) => (
                      <li key={r.slug}>
                        <button onClick={() => openArticle(r.slug)} className="text-blueprint hover:text-blueprint-hover text-left">{r.title}</button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {activeArticle && relatedTips.length > 0 && (
                <div>
                  <div className="field-label mb-2">Helpful tips</div>
                  <ul className="list-disc pl-4 space-y-2 text-xs text-ink-500">
                    {relatedTips.slice(0, 3).map((tip, i) => <li key={i}>{tip}</li>)}
                  </ul>
                </div>
              )}
              {isLanding && recent.length > 0 && (
                <div>
                  <div className="field-label mb-2">Recently viewed</div>
                  <ul className="space-y-2 text-sm">
                    {recent.map(getArticle).filter((a): a is HelpArticle => Boolean(a)).map((a) => (
                      <li key={a.slug}>
                        <button onClick={() => openArticle(a.slug)} className="text-blueprint hover:text-blueprint-hover text-left">{a.title}</button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </aside>
          </div>
        )}
      </div>
    </>
  );
}

function LearningCenterHome({
  videoRef, completed, recent, onOpenArticle, onOpenCategory,
}: {
  videoRef: React.RefObject<HelpVideoHandle>;
  completed: string[];
  recent: string[];
  onOpenArticle: (slug: string) => void;
  onOpenCategory: (key: HelpCategoryKey) => void;
}) {
  const pathArticles = useMemo(
    () => LEARNING_PATH.map((step) => ({ title: step.title, articles: step.slugs.map(getArticle).filter((a): a is HelpArticle => Boolean(a)) })),
    [],
  );
  const pathTotal = pathArticles.reduce((n, s) => n + s.articles.length, 0);
  const pathDone = pathArticles.reduce((n, s) => n + s.articles.filter((a) => completed.includes(a.slug)).length, 0);
  const recentArticles = recent.map(getArticle).filter((a): a is HelpArticle => Boolean(a));

  return (
    <div className="space-y-8">
      <section aria-labelledby="lc-welcome" className="panel tick-frame p-6 space-y-4">
        <div>
          <div className="field-label mb-2">Featured introduction</div>
          <h2 id="lc-welcome" className="text-xl font-semibold text-ink-100">Welcome to Reality Capture</h2>
          <p className="text-sm text-ink-300 mt-2 max-w-measure">
            Reality Capture connects site capture, drawings, BIM models and quality records in one auditable workflow, so
            engineers can find the latest valid drawing, record what they see on site, and follow every issue to close-out.
            Watch the walkthrough first, then follow the learning path below.
          </p>
          {INTRO_VIDEO.durationSeconds > 0 && (
            <p className="text-xs text-ink-500 mt-2">Video length: {formatDuration(INTRO_VIDEO.durationSeconds)} · English subtitles included</p>
          )}
        </div>
        <HelpVideoPlayer ref={videoRef} />
      </section>

      <section aria-labelledby="lc-path" className="space-y-4">
        <div className="flex items-end justify-between gap-4 flex-wrap">
          <div>
            <h2 id="lc-path" className="text-lg font-semibold text-ink-100">Your learning path</h2>
            <p className="text-xs text-ink-500 mt-2">The recommended order for a new engineer. Mark each tutorial complete as you go.</p>
          </div>
          <div className="text-xs text-ink-300" role="status">{pathDone} of {pathTotal} complete</div>
        </div>
        <div className="h-1.5 rounded-full bg-base-700 overflow-hidden" role="progressbar" aria-label="Learning path progress" aria-valuemin={0} aria-valuemax={pathTotal} aria-valuenow={pathDone}>
          <div className="h-full bg-signal" style={{ width: `${pathTotal ? (pathDone / pathTotal) * 100 : 0}%` }} />
        </div>
        <div className="space-y-4">
          {pathArticles.map((step) => (
            <div key={step.title}>
              <div className="text-xs text-ink-500 font-medium mb-2">{step.title}</div>
              <ul className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {step.articles.map((a) => (
                  <li key={a.slug}><ArticleCard article={a} onOpen={onOpenArticle} completed={completed.includes(a.slug)} /></li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="lc-tasks" className="space-y-4">
        <h2 id="lc-tasks" className="text-lg font-semibold text-ink-100">Task videos</h2>
        <p className="text-sm text-ink-300">Short videos that show one task from start to finish.</p>
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {TASK_VIDEOS.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                onClick={() => onOpenArticle(t.articleSlugs[0])}
                className="panel w-full text-left p-4 space-y-2 hover:border-base-500 focus-visible:outline focus-visible:outline-2"
              >
                <div className="text-sm font-medium text-ink-100">{t.title}</div>
                <div className="text-xs text-ink-500">Video · {formatDuration(t.durationSeconds)} · English subtitles</div>
              </button>
            </li>
          ))}
        </ul>
      </section>

      {recentArticles.length > 0 && (
        <section aria-labelledby="lc-recent" className="space-y-4">
          <h2 id="lc-recent" className="text-lg font-semibold text-ink-100">Recently viewed</h2>
          <ul className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {recentArticles.slice(0, 4).map((a) => (
              <li key={a.slug}><ArticleCard article={a} onOpen={onOpenArticle} completed={completed.includes(a.slug)} /></li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="lc-categories" className="space-y-4">
        <h2 id="lc-categories" className="text-lg font-semibold text-ink-100">Browse by topic</h2>
        <ul className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {HELP_CATEGORIES.map((key) => {
            const list = getArticlesByCategory(key);
            const beginner = list.filter((a) => getDifficulty(a) === 'beginner').length;
            const done = list.filter((a) => completed.includes(a.slug)).length;
            return (
              <li key={key}>
                <button type="button" onClick={() => onOpenCategory(key)} className="text-left w-full panel p-4 hover:bg-base-700 transition-colors h-full">
                  <div className="font-medium text-ink-100 text-sm">{HELP_CATEGORY_LABELS[key]}</div>
                  <div className="text-xs text-ink-500 mt-2">{list.length} tutorial{list.length === 1 ? '' : 's'} · {beginner} beginner · {done} complete</div>
                </button>
              </li>
            );
          })}
        </ul>
        <p className="text-xs text-ink-500">{ALL_HELP_ARTICLES.length} tutorials in total.</p>
      </section>
    </div>
  );
}

function RoleGuideList({
  roleLabel, articles, completed, onOpenArticle,
}: {
  roleLabel: string;
  articles: HelpArticle[];
  completed: string[];
  onOpenArticle: (slug: string) => void;
}) {
  return (
    <div>
      <h1 className="text-lg font-semibold text-ink-100 mb-2">Guide for {roleLabel}</h1>
      <p className="text-xs text-ink-500 mb-4">
        A quick-start subset of the Learning Center for your role. The rest is still available via the categories on the left.
      </p>
      {articles.length === 0 ? (
        <div className="text-sm text-ink-500">No role-specific guide is available yet for {roleLabel}.</div>
      ) : (
        <ul className="grid grid-cols-1 gap-4">
          {articles.map((a) => (
            <li key={a.slug}><ArticleCard article={a} onOpen={onOpenArticle} completed={completed.includes(a.slug)} /></li>
          ))}
        </ul>
      )}
    </div>
  );
}

function CategoryArticleList({
  category, articles, completed, onOpenArticle,
}: {
  category: HelpCategoryKey;
  articles: ReturnType<typeof getArticlesByCategory>;
  completed: string[];
  onOpenArticle: (slug: string) => void;
}) {
  if (articles.length === 0) {
    return (
      <div className="text-sm text-ink-500">
        No articles in {HELP_CATEGORY_LABELS[category]} yet.
      </div>
    );
  }

  return (
    <div>
      <h1 className="text-lg font-semibold text-ink-100 mb-4">{HELP_CATEGORY_LABELS[category]}</h1>
      <ul className="grid grid-cols-1 gap-4">
        {articles.map((a) => (
          <li key={a.slug}><ArticleCard article={a} onOpen={onOpenArticle} completed={completed.includes(a.slug)} /></li>
        ))}
      </ul>
    </div>
  );
}

function SearchResultsPanel({
  query, results, completed, onOpenArticle,
}: {
  query: string;
  results: ReturnType<typeof searchHelpArticles>;
  completed: string[];
  onOpenArticle: (slug: string) => void;
}) {
  if (results.length === 0) {
    return (
      <div className="panel tick-frame p-8 text-center space-y-4">
        <p className="text-sm text-ink-300">No tutorials matched "{query}".</p>
        <p className="text-xs text-ink-500">
          Try a shorter term, or browse a topic: {HELP_CATEGORIES.slice(0, 4).map((c) => HELP_CATEGORY_LABELS[c]).join(', ')}.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <p className="text-xs text-ink-500" role="status">{results.length} result{results.length === 1 ? '' : 's'} for "{query}"</p>
      <ul className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {results.map(({ article }) => (
          <li key={article.slug}><ArticleCard article={article} onOpen={onOpenArticle} completed={completed.includes(article.slug)} /></li>
        ))}
      </ul>
    </div>
  );
}
