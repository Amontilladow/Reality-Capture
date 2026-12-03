import type { HelpArticle } from '../../content/help';
import { HELP_CATEGORY_LABELS } from '../../content/help';
import { DIFFICULTY_LABELS, getDifficulty, readingMinutes } from '../../content/help/learning';
import { getTaskVideo } from '../../content/help/video';

// One tutorial card: title, short description, category, level, reading
// time, and whether a video covers it. A completed tutorial shows a tick.
export function ArticleCard({
  article, onOpen, completed,
}: { article: HelpArticle; onOpen: (slug: string) => void; completed?: boolean }) {
  const level = getDifficulty(article);
  return (
    <button
      type="button"
      onClick={() => onOpen(article.slug)}
      className="text-left w-full panel p-4 hover:bg-base-700 transition-colors h-full flex flex-col gap-2"
    >
      <div className="flex items-center gap-2 text-xs text-ink-500 font-medium">
        <span className="truncate">{HELP_CATEGORY_LABELS[article.category]}</span>
        {completed && <span className="ml-auto badge bg-ok/15 text-ok" aria-label="Completed">✓ Completed</span>}
      </div>
      <div className="font-medium text-ink-100 text-sm">{article.title}</div>
      <div className="text-xs text-ink-500 max-w-measure">{article.summary}</div>
      <div className="mt-auto pt-2 flex flex-wrap items-center gap-2 text-xs">
        <span className={`badge ${level === 'beginner' ? 'bg-ok/15 text-ok' : 'bg-warn/15 text-warn'}`}>{DIFFICULTY_LABELS[level]}</span>
        <span className="text-ink-500">{readingMinutes(article)} min read</span>
        {(article.videoChapter || getTaskVideo(article.slug)) && <span className="badge bg-blueprint/15 text-blueprint">Video</span>}
      </div>
    </button>
  );
}
