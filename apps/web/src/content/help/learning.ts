import type { HelpArticle, HelpCategoryKey, HelpDifficulty } from './types';

// Recommended order for a new engineer. Every slug is an existing article
// (checked by learning.test.ts).
export const LEARNING_PATH: { title: string; slugs: string[] }[] = [
  { title: 'Step 1 · Find your way around', slugs: ['welcome-to-engineeringos', 'logging-in', 'navigating-the-platform', 'selecting-a-project'] },
  { title: 'Step 2 · Controlled drawings', slugs: ['understanding-the-site-drawing-hub', 'understanding-drawing-status-and-revisions', 'registering-a-drawing', 'opening-a-drawing-and-checking-revisions'] },
  { title: 'Step 3 · Record and resolve problems', slugs: ['understanding-issues', 'creating-an-issue', 'understanding-snagging', 'understanding-qaqc-records'] },
  { title: 'Step 4 · Models, captures and tools', slugs: ['uploading-a-bim-model', 'using-the-bim-viewer', 'understanding-gis-preparation'] },
];

// Articles written before the Learning Center have no explicit level; the
// default below is by category and is only a fallback. Articles that set
// `difficulty` themselves always win.
const BEGINNER_CATEGORIES: HelpCategoryKey[] = ['getting-started', 'faq', 'glossary', 'dashboard-projects', 'notifications-email', 'my-workspace'];

export function getDifficulty(a: HelpArticle): HelpDifficulty {
  if (a.difficulty) return a.difficulty;
  return BEGINNER_CATEGORIES.includes(a.category) ? 'beginner' : 'intermediate';
}

export const DIFFICULTY_LABELS: Record<HelpDifficulty, string> = { beginner: 'Beginner', intermediate: 'Intermediate' };

function textOf(a: HelpArticle): string {
  const parts: (string | undefined)[] = [
    a.summary, a.whatItDoes, a.whenToUse, a.whoCanUse, a.requiredPermissions, a.attachments, a.afterSubmission,
    a.whoIsNotified, a.reviewEditApproveClose, a.howToTrackProgress, a.practicalExample,
    ...(a.prerequisites ?? []), ...(a.steps ?? []), ...(a.infoToEnter ?? []), ...(a.commonMistakes ?? []),
    ...(a.troubleshootingSteps ?? []).flatMap((t) => [t.problem, t.likelyCause, t.fix]),
  ];
  return parts.filter(Boolean).join(' ');
}

// Roughly 200 words per minute, never less than one minute.
export function readingMinutes(a: HelpArticle): number {
  const words = textOf(a).split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 200));
}
