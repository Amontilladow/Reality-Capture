import type { ReactNode } from 'react';
import { Alert } from '../ui/Alert';
import type { HelpArticle } from '../../content/help';
import { getRelatedArticles } from '../../content/help';
import { DIFFICULTY_LABELS, getDifficulty, readingMinutes } from '../../content/help/learning';
import { VIDEO_CHAPTERS, formatDuration, getTaskVideo } from '../../content/help/video';
import { HelpVideoPlayer } from './HelpVideoPlayer';
import { slugifySectionTitle } from './article-sections';

// Renders the brief's 16-field article template: but only the fields a
// given article actually has.
interface ArticleViewProps {
  article: HelpArticle;
  onOpenArticle: (slug: string) => void;
  completed?: boolean;
  onToggleCompleted?: (slug: string) => void;
  previous?: HelpArticle;
  next?: HelpArticle;
  onBackToLearningCenter?: () => void;
  onWatchChapter?: (chapterId: string) => void;
}

export function ArticleView({ article, onOpenArticle, completed, onToggleCompleted, previous, next, onBackToLearningCenter, onWatchChapter }: ArticleViewProps) {
  const related = getRelatedArticles(article);
  const level = getDifficulty(article);
  const taskVideo = getTaskVideo(article.slug);
  const chapter = article.videoChapter ? VIDEO_CHAPTERS.find((c) => c.id === article.videoChapter) : undefined;

  return (
    <article className="space-y-6">
      <header>
        {onBackToLearningCenter && (
          <button type="button" onClick={onBackToLearningCenter} className="text-xs text-blueprint hover:text-blueprint-hover mb-4">
            ← Back to the Learning Center
          </button>
        )}
        <h1 className="text-xl font-semibold text-ink-100">{article.title}</h1>
        <p className="text-sm text-ink-300 mt-2">{article.summary}</p>
        <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
          <span className={`badge ${level === 'beginner' ? 'bg-ok/15 text-ok' : 'bg-warn/15 text-warn'}`}>{DIFFICULTY_LABELS[level]}</span>
          <span className="text-ink-500">{readingMinutes(article)} min read</span>
          {chapter && onWatchChapter && (
            <button type="button" onClick={() => onWatchChapter(chapter.id)} className="badge bg-blueprint/15 text-blueprint hover:bg-blueprint/25">
              ▶ Watch: {chapter.title}
            </button>
          )}
        </div>
      </header>

      {taskVideo && (
        <section aria-label="Task video" className="space-y-2">
          <div className="field-label">Watch: {taskVideo.title} · {formatDuration(taskVideo.durationSeconds)}</div>
          <HelpVideoPlayer key={taskVideo.id} video={taskVideo} compact />
        </section>
      )}

      {article.notYetAvailable && (
        <Alert tone="warning" title="Not yet available">
          This capability is planned but not yet available in M4OS.
        </Alert>
      )}

      {article.whatItDoes && (
        <Section title="What this feature does"><p>{article.whatItDoes}</p></Section>
      )}
      {article.screenshots && article.screenshots.length > 0 && (
        <Section title="What it looks like">
          <div className="space-y-4">
            {article.screenshots.map((shot) => (
              <figure key={shot.file}>
                <img
                  src={`/learning/screens/${shot.file}`}
                  alt={shot.alt}
                  loading="lazy"
                  className="w-full rounded-lg border border-base-600"
                />
                <figcaption className="text-xs text-ink-500 mt-2">{shot.caption}</figcaption>
              </figure>
            ))}
          </div>
        </Section>
      )}
      {article.whenToUse && (
        <Section title="When to use it"><p>{article.whenToUse}</p></Section>
      )}
      {article.whoCanUse && (
        <Section title="Who can use it"><p>{article.whoCanUse}</p></Section>
      )}
      {article.requiredPermissions && (
        <Section title="Required permissions"><p>{article.requiredPermissions}</p></Section>
      )}
      {article.prerequisites && article.prerequisites.length > 0 && (
        <Section title="Prerequisites">
          <ul className="list-disc pl-6 space-y-2">{article.prerequisites.map((p, i) => <li key={i}>{p}</li>)}</ul>
        </Section>
      )}
      {article.steps && article.steps.length > 0 && (
        <Section title="Step-by-step instructions">
          <ol className="list-decimal pl-6 space-y-2">{article.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
        </Section>
      )}
      {article.infoToEnter && article.infoToEnter.length > 0 && (
        <Section title="Information you must enter">
          <ul className="list-disc pl-6 space-y-2">{article.infoToEnter.map((s, i) => <li key={i}>{s}</li>)}</ul>
        </Section>
      )}
      {article.attachments && (
        <Section title="Attachments or supporting documents"><p>{article.attachments}</p></Section>
      )}
      {article.afterSubmission && (
        <Section title="What happens after submission"><p>{article.afterSubmission}</p></Section>
      )}
      {article.whoIsNotified && (
        <Section title="Who is notified"><p>{article.whoIsNotified}</p></Section>
      )}
      {article.reviewEditApproveClose && (
        <Section title="Who can review, edit, approve, or close the record"><p>{article.reviewEditApproveClose}</p></Section>
      )}
      {article.howToTrackProgress && (
        <Section title="How to track progress"><p>{article.howToTrackProgress}</p></Section>
      )}
      {article.practicalExample && (
        <Section title="Practical example"><p>{article.practicalExample}</p></Section>
      )}
      {article.commonMistakes && article.commonMistakes.length > 0 && (
        <Section title="Common mistakes">
          <ul className="list-disc pl-6 space-y-2">{article.commonMistakes.map((s, i) => <li key={i}>{s}</li>)}</ul>
        </Section>
      )}
      {article.troubleshootingSteps && article.troubleshootingSteps.length > 0 && (
        <Section title="Troubleshooting">
          <div className="space-y-4">
            {article.troubleshootingSteps.map((t, i) => (
              <div key={i} className="panel p-4">
                <div className="font-medium text-ink-100 text-sm">{t.problem}</div>
                {t.likelyCause && <div className="text-xs text-ink-500 mt-0">Likely cause: {t.likelyCause}</div>}
                <div className="text-sm text-ink-300 mt-2">{t.fix}</div>
              </div>
            ))}
          </div>
        </Section>
      )}

      {related.length > 0 && (
        <Section title="Related articles">
          <ul className="space-y-2">
            {related.map((r) => (
              <li key={r.slug}>
                <button onClick={() => onOpenArticle(r.slug)} className="text-blueprint hover:text-blueprint-hover text-sm underline">
                  {r.title}
                </button>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {(onToggleCompleted || previous || next) && (
        <footer className="pt-4 border-t border-base-600 space-y-4">
          {onToggleCompleted && (
            <button
              type="button"
              onClick={() => onToggleCompleted(article.slug)}
              aria-pressed={Boolean(completed)}
              className={completed ? 'btn-secondary' : 'btn-primary'}
            >
              {completed ? '✓ Completed (select to undo)' : 'Mark as complete'}
            </button>
          )}
          {(previous || next) && (
            <nav aria-label="Tutorial navigation" className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {previous ? (
                <button type="button" onClick={() => onOpenArticle(previous.slug)} className="panel p-4 text-left hover:bg-base-700 transition-colors">
                  <div className="text-xs text-ink-500">← Previous</div>
                  <div className="text-sm text-ink-100">{previous.title}</div>
                </button>
              ) : <span />}
              {next ? (
                <button type="button" onClick={() => onOpenArticle(next.slug)} className="panel p-4 text-left sm:text-right hover:bg-base-700 transition-colors">
                  <div className="text-xs text-ink-500">Next →</div>
                  <div className="text-sm text-ink-100">{next.title}</div>
                </button>
              ) : <span />}
            </nav>
          )}
        </footer>
      )}
    </article>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section id={slugifySectionTitle(title)}>
      <h2 className="text-xs text-ink-500 mb-2 font-medium">{title}</h2>
      <div className="text-sm text-ink-300 leading-relaxed">{children}</div>
    </section>
  );
}
