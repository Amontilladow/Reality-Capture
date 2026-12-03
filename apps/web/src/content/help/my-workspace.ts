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
  {
    slug: 'using-workforce-activity-and-schedule',
    category: 'my-workspace',
    title: 'Using Workforce: your activity, schedule and time off',
    summary: 'See your own tracked activity, set preferred working hours and request time off.',
    difficulty: 'beginner',
    keywords: ['workforce', 'activity', 'schedule', 'shift', 'time off', 'absence', 'leave', 'vacation', 'calendar'],
    whatItDoes: 'Workforce has three tabs: My activity, My schedule and Team admin (admins only). My activity shows your own tracked time for the last 7 days. It stays empty until a device is enrolled and reporting. My schedule is where you set preferred working days with start and end times, see your upcoming shifts and request time off.',
    whoCanUse: 'Every user sees My activity and My schedule. The page states that it shows only your own activity.',
    steps: [
      'Select "Workforce" in the left sidebar.',
      'On "My activity", read the line at the top for your monitoring level and whether screenshots are used, then the "Last 7 days" section.',
      'Open "My schedule". For each day, tick whether it is a preferred day and enter a Start and End time.',
      'To ask for leave, go to "Request time off", choose the Type, enter the Start and End dates and an optional Reason, then select "Request".',
      'Your submitted requests appear under "My absence requests". An admin approves or declines them.',
    ],
    afterSubmission: 'The request is listed with its status until an admin decides.',
    commonMistakes: [
      'Expecting activity to appear without a device. The data comes from an enrolled device agent, not from using the web app.',
      'Looking for screenshots. They only appear when your company has enabled them, otherwise the page says "Screenshots are not enabled for this company."',
    ],
    relatedSlugs: ['workforce-admin-settings', 'using-my-calendar-and-saved-items'],
  },
  {
    slug: 'workforce-admin-settings',
    category: 'my-workspace',
    title: 'Workforce admin settings: monitoring, reporting lines and absences',
    summary: 'What the Team admin tab controls, and the privacy settings to review before changing anything.',
    difficulty: 'intermediate',
    keywords: ['workforce admin', 'monitoring level', 'screenshots', 'window title', 'retention', 'reporting lines', 'manager', 'productivity', 'shift schedule', 'absence requests'],
    whatItDoes: 'The Team admin tab holds company-wide settings: Privacy & monitoring settings, Reporting lines, Application productivity, a Company report, a Shift schedule and Absence requests. Reporting lines set who each manager sees in their team view. Application productivity classifies each reported application as productive, neutral or unproductive.',
    requiredPermissions: 'Company admin. The tab is not shown to other users.',
    steps: [
      'Select "Workforce", then "Team admin".',
      'Under "Privacy & monitoring settings", review the Monitoring level and Retention (days) before changing anything. Screenshot capture and window title capture are two separate switches and both are off by default.',
      'Under "Reporting lines", choose a Manager for each user. A manager then sees direct reports and the people who report to them.',
      'Under "Absence requests", approve or decline each request.',
    ],
    commonMistakes: [
      'Turning on screenshot or window title capture without checking your company\'s employee-monitoring disclosure requirements. The page itself warns about this, and a window title can reveal a document name, email subject or browser tab title.',
    ],
    relatedSlugs: ['using-workforce-activity-and-schedule'],
  },
];
