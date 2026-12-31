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
    keywords: ['my tasks', 'to-do', 'reminder', 'assigned to me', 'personal task', 'answer task', 'task status', 'blocked', 'delegated', 'project tasks'],
    whatItDoes: 'My tasks lists project records assigned to you or waiting on you, plus your own tasks and reminders. A task someone gives you is theirs to change: you open it and send your answer with a status (In progress, Blocked or Done), and they see every answer in its history. The Technical Manager and the Super Admin also get a Project tasks tab with every task on the project.',
    steps: [
      'Expand "My workspace" in the left sidebar and select "My tasks".',
      'Read the "Assigned to me" tab. Open an item to update it in its own module.',
      'Select "New task" to add a task (pick a project and a person to give it to someone), or "Add reminder" to add a reminder.',
      'To answer a task someone gave you, open it, choose In progress, Blocked or Done, write your answer and select "Send answer".',
      'Under Delegated, open a task you gave someone to read their answers, reply, or send it back.',
      'Technical Manager and Super Admin: open "Project tasks" to see every task on the project and its answers.',
    ],
    relatedSlugs: ['using-my-calendar-and-saved-items'],
  },
  {
    slug: 'using-my-calendar-and-saved-items',
    category: 'my-workspace',
    title: 'Using My calendar and My saved items',
    summary: 'Your deadlines and reminders in one calendar, and a list of records you have saved.',
    difficulty: 'beginner',
    keywords: ['calendar', 'sticky notes', 'clock', 'time zone', 'saved items', 'deadlines', 'connect calendar', 'meetings'],
    whatItDoes: 'My calendar shows your deadlines, inspections and reminders. Inside a project it adds that project\'s deadlines. If you connect a calendar it can also show your meetings. "Saved items" lists records you saved.',
    steps: [
      'Expand "My workspace" in the left sidebar and select "Calendar". Open it from inside a project to include that project\'s deadlines.',
      'Sticky notes are at the top of the calendar. The 12 or 24-hour clock setting is under "Upcoming deadlines"; if you have not saved a time zone yet, you can save it there too.',
      'Select "Saved items" to see what you saved.',
    ],
    relatedSlugs: ['using-my-tasks'],
  },
  {
    slug: 'using-workforce-activity-and-schedule',
    category: 'my-workspace',
    title: 'Using Workforce: activity, screenshots and schedules',
    summary: 'For the super admin: see tracked activity and screenshots for each person, and enroll the PCs that record them.',
    difficulty: 'beginner',
    keywords: ['workforce', 'activity', 'schedule', 'shift', 'time off', 'absence', 'leave', 'vacation', 'calendar'],
    whatItDoes: 'Workforce shows tracked time, apps used and screenshots for each person over the last 7 days. The data comes only from the M4OS Workforce Agent installed on each employee\'s Windows PC; using the M4OS website records nothing. Capture PCs is where you create an enrollment code for an employee and see which PCs are reporting.',
    whoCanUse: 'The company super admin only. Nobody else can open Workforce or reach its data.',
    steps: [
      'Select "Workforce" in the left sidebar.',
      'Open "Capture PCs", choose the employee and select "Create enrollment code".',
      'On that employee\'s Windows PC, signed in as them, download the installer, run it and enter the code. The PC then shows as Reporting.',
      'To record screenshots, turn on "Enable periodic screenshot capture" under "Monitoring & people" and choose how often.',
      'On "Activity", choose a person to see their last 7 days and their screenshots.',
    ],
    afterSubmission: 'Activity appears within a few minutes of the PC reporting. Screenshots follow at the interval you chose.',
    commonMistakes: [
      'Expecting activity to appear without an enrolled PC. The data comes only from the Workforce Agent on each PC, not from using the website.',
      'Looking for screenshots before turning them on. They only appear once screenshot capture is enabled; otherwise the page says "Screenshots are not enabled for this company."',
    ],
    relatedSlugs: ['workforce-admin-settings', 'using-my-calendar-and-saved-items'],
  },
  {
    slug: 'workforce-admin-settings',
    category: 'my-workspace',
    title: 'Workforce admin settings: monitoring, reporting lines and absences',
    summary: 'What the Workforce admin tabs control, and the privacy settings to review before changing anything.',
    difficulty: 'intermediate',
    keywords: ['workforce admin', 'monitoring level', 'screenshots', 'window title', 'retention', 'reporting lines', 'manager', 'productivity', 'shift schedule', 'absence requests'],
    whatItDoes: 'The admin tabs hold company-wide settings: Privacy & monitoring settings, Reporting lines, Application productivity, a Company report, a Shift schedule and Absence requests. Reporting lines set who each manager sees in their team view. Application productivity classifies each reported application as productive, neutral or unproductive.',
    requiredPermissions: 'Super admin. Workforce is not shown to anyone else, and the server refuses everyone else.',
    steps: [
      'Select "Workforce", then "Monitoring & people".',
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
