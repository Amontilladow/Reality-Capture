import type { HelpArticle } from './types';

// "My workspace" sidebar group: My tasks, My calendar (Calendar inside a
// project) and My saved items. Verified against MyTasksPage, MyCalendarPage,
// SavedItemsPage and the running app at commit 76602ba.

export const myWorkspaceArticles: HelpArticle[] = [
  {
    slug: 'using-my-tasks',
    category: 'my-workspace',
    title: 'Using My tasks',
    summary: 'See work assigned to you, add your own private tasks and set reminders.',
    difficulty: 'beginner',
    keywords: ['my tasks', 'to-do', 'reminder', 'assigned to me', 'personal task'],
    whatItDoes: 'My tasks lists project records assigned to you or waiting on you, plus your own private tasks and reminders, in four tabs: Assigned to me, Personal, Reminders and Completed.',
    steps: [
      'Expand "My workspace" in the left sidebar and select "My tasks".',
      'Read the "Assigned to me" tab. Open an item to update it in its own module.',
      'Select "New task" to add a private task, or "Add reminder" to add a reminder.',
      'Use the Personal, Reminders and Completed tabs to see the rest.',
    ],
    relatedSlugs: ['using-my-calendar-and-saved-items'],
  },
  {
    slug: 'using-my-calendar-and-saved-items',
    category: 'my-workspace',
    title: 'Using My calendar and My saved items',
    summary: 'Your deadlines and reminders in one calendar, and a list of records you have saved.',
    difficulty: 'beginner',
    keywords: ['calendar', 'saved items', 'deadlines', 'connect calendar', 'meetings'],
    whatItDoes: 'My calendar shows your deadlines, inspections and reminders. Inside a project the calendar is under "Reporting & insights" and adds that project\'s deadlines. If you connect a calendar it can also show your meetings. "My saved items" lists records you saved.',
    steps: [
      'Expand "My workspace" and select "My calendar" (inside a project, open "Reporting & insights" and select "Calendar").',
      'Select "My saved items" to see what you saved.',
    ],
    relatedSlugs: ['using-my-tasks'],
  },
];
