import { APPROVED_MIGRATION_CEILING, HELD_MIGRATION_NUMBERS } from '../../database/migration-selection';
import { GLOBAL_GUARDS } from '../../global-guards';
import { SubscriptionGuard } from '../../common/guards/subscription.guard';

/**
 * Future updates: every M4OS feature that is built (or scoped) but switched off, so the Platform Owner can see
 * what is waiting and exactly what turning each one on needs. Owner's request, 26 Dec 2026: "showing the switched
 * off items so I can have them ready the moment I feel is needed, plus, this will help me not to forget".
 *
 * HOW TO ADD AN ITEM: when a feature is merged with its switch off, a migration is held, or a feature is scoped but
 * not built, add one entry below in the same PR. The tests fail if a held migration has no entry here.
 *
 * Nothing here turns anything on. `live` only READS whether the switch is on in this deployment and returns a
 * boolean: it never returns a setting's value, so no key, token or address leaves the server. Items whose switch
 * lives in the web build (VITE_*) are checked by the web app (`checkedBy: 'web'`).
 */

export type FutureUpdateStatus = 'off' | 'held' | 'not_built';
export type FutureUpdateNeed = 'server_setting' | 'migration' | 'outside_setup' | 'code_change' | 'cost' | 'decision';
export type FutureUpdateArea = 'Mail and alerts' | 'Mail and calendars' | 'Reports and BI' | 'Plans and payments' | 'Drawings' | 'Toolbox' | 'Huddle and sharing' | 'Workforce' | 'Platform';

export interface FutureUpdate {
  id: string;
  name: string;
  /** What it does, in one line. */
  summary: string;
  area: FutureUpdateArea;
  status: FutureUpdateStatus;
  /** ISO date it was switched off, held or scoped; null when it was never switched on. */
  since: string | null;
  /** Why it is off, in plain words. */
  why: string;
  needs: FutureUpdateNeed[];
  /** Exactly what turning it on takes, in order. */
  steps: string[];
  /** Any spend, as known; null when it costs nothing. */
  cost: string | null;
  /** Held migration number(s) this item waits for. */
  migrations?: number[];
  /** The web build setting checked in the browser (VITE_*), for items the API cannot see. */
  webFlag?: string;
  /** Reads (never returns) this deployment's setting. Absent when there is no switch to read (not built). */
  live?: (env: (key: string) => string | undefined) => boolean;
}

const isTrue = (v: string | undefined) => (v ?? '').trim().toLowerCase() === 'true';
const isSet = (v: string | undefined) => (v ?? '').trim() !== '';
const migrationReleased = (n: number) => n <= APPROVED_MIGRATION_CEILING && !HELD_MIGRATION_NUMBERS.has(n);

export const FUTURE_UPDATES: readonly FutureUpdate[] = [
  {
    id: 'openinbox-intake',
    name: 'OpenInbox mail intake',
    summary: 'Files mail sent to project addresses on m4os.com into RFIs, the Documents Hub review queue and snags, and adds OpenInbox accounts to the Mail page.',
    area: 'Mail and alerts',
    status: 'held',
    since: '2026-12-26',
    why: 'Built as a pilot for m4os.com only and merged with its switch off. OpenInbox is not set up on Cloudflare yet.',
    needs: ['outside_setup', 'migration', 'server_setting'],
    steps: [
      'Confirm m4os.com does not already receive mail anywhere else, because OpenInbox takes over its mail routing.',
      'Deploy OpenInbox to the Cloudflare account that holds m4os.com, with one test address.',
      'Release migration 139 in a reviewed change (move it into migrations and raise the migration ceiling).',
      'Set OPENINBOX_ENABLED to true on the API service in Render.',
      'Connect the OpenInbox instance on the Email intake page and map the first address to a project.',
    ],
    cost: "Cloudflare's free plan covers a pilot. Attachments over 950 KB need Cloudflare R2, which needs a payment card on the Cloudflare account.",
    migrations: [139],
    live: (env) => isTrue(env('OPENINBOX_ENABLED')) && migrationReleased(139),
  },
  {
    id: 'superset-bi',
    name: 'Business intelligence dashboards (Superset)',
    summary: 'Four management dashboards (engineering overview, drawing register, RFIs and issues, import activity) built on Apache Superset.',
    area: 'Reports and BI',
    status: 'held',
    since: '2026-12-25',
    why: 'Running on staging only, with made-up data. It is not connected to the live M4OS data until the production blockers are closed.',
    needs: ['outside_setup', 'decision', 'cost'],
    steps: [
      'Sign in through Microsoft 365 (Entra) with multi-factor sign-in, and give each person their own account instead of the shared viewer.',
      'Close the database session settings that any SQL session could use to see other companies.',
      'Map the production company, create a dedicated read-only BI identity and a private network path to the database.',
      'Time the dashboards on production-sized data, and add monitoring and a restore test.',
      'Show the data timestamps honestly, then deploy a production Superset service on your approval.',
    ],
    cost: 'A production Superset web service and its small settings database on Render (staging runs about USD 6 a month for its database alone, list price).',
  },
  {
    id: 'whatsapp-alerts',
    name: 'WhatsApp alerts',
    summary: 'Sends M4OS notifications, such as new issues and drawing changes, to the WhatsApp of people who opted in.',
    area: 'Mail and alerts',
    status: 'off',
    since: '2026-12-25',
    why: 'The pilot is on hold until further notice (your decision, 25 Dec 2026). The Meta account is not connected.',
    needs: ['outside_setup', 'server_setting', 'cost'],
    steps: [
      'Complete Meta Business verification and register the sending phone number.',
      'Have the message template approved in Meta Business Manager, with two body placeholders: title, then body.',
      'Fill in the WHATSAPP_ settings (account, phone number, access token, template, app secret, webhook token) on the API service in Render.',
      'Test with one person who has opted in, then open it to the project.',
    ],
    cost: 'Meta charges per message conversation; check Meta\'s current WhatsApp Business pricing before switching on.',
    live: (env) => isSet(env('WHATSAPP_BUSINESS_ACCOUNT_ID')) && isSet(env('WHATSAPP_PHONE_NUMBER_ID')) && isSet(env('WHATSAPP_ACCESS_TOKEN')) && isSet(env('WHATSAPP_TEMPLATE_NAME')),
  },
  {
    id: 'telegram-bot',
    name: 'Telegram bot',
    summary: "A Telegram bot that answers project questions and posts updates, using M4OS's read-only API and webhooks.",
    area: 'Mail and alerts',
    status: 'not_built',
    since: '2026-12-21',
    why: 'Scoped only (AstrBot trial). It waits for a pilot project, a hosting choice and a model budget.',
    needs: ['decision', 'outside_setup', 'cost'],
    steps: [
      'Choose the pilot project (Yamm Beach Villas was suggested).',
      'Choose hosting: the company IT server, or Render.',
      'Set a monthly budget for the AI model.',
      'Create a project-scoped API key and a webhook in Developer settings, then build and test the bot.',
    ],
    cost: 'Hosting (about USD 25 a month for a 1 CPU, 2 GB service on Render, checked 21 Dec 2026) plus the AI model.',
  },
  {
    id: 'phone-push',
    name: 'Phone app push notifications',
    summary: 'Shows a lock-screen alert from the M4OS phone app for each new notification, even when the app is closed.',
    area: 'Mail and alerts',
    status: 'held',
    since: '2026-12-18',
    why: 'Built and merged, but migration 127 is held, Firebase is not set up and it has not been tested on a real phone.',
    needs: ['outside_setup', 'server_setting', 'migration'],
    steps: [
      'Create a Firebase project on the free Spark plan and add the Android app com.engineeringos.capture.',
      'Put the Firebase service-account JSON into FCM_SERVICE_ACCOUNT_JSON on the API service in Render.',
      'Release migration 127 in a reviewed change.',
      'Build the Android app with its google-services.json and run the phone test in docs/mobile-native-push.md.',
    ],
    cost: 'Free on Android. iPhone push needs the Apple Developer Program, USD 99 a year (checked 17 Dec 2026).',
    migrations: [127],
    live: (env) => (isSet(env('FCM_SERVICE_ACCOUNT_JSON')) || isSet(env('APNS_KEY_P8'))) && migrationReleased(127),
  },
  {
    id: 'browser-push',
    name: 'Browser push notifications',
    summary: 'Alerts on computers and phones from the browser, and from the home-screen app on iPhone, while M4OS is closed.',
    area: 'Mail and alerts',
    status: 'off',
    since: null,
    why: 'Waiting for its pair of server keys (VAPID), made once on the API.',
    needs: ['server_setting'],
    steps: [
      "Generate the key pair once from the API service's Shell in Render (the command is in render.yaml).",
      'Set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY on the API service in Render.',
      'Turn on notifications from the web app switch on one device to test.',
    ],
    cost: null,
    live: (env) => isSet(env('VAPID_PUBLIC_KEY')) && isSet(env('VAPID_PRIVATE_KEY')),
  },
  {
    id: 'plan-limits',
    name: 'Subscription plan limits',
    summary: "Limits each company's projects, users, storage and premium features (Workforce, BIM, audit export) by its plan.",
    area: 'Plans and payments',
    status: 'off',
    since: '2026-12-20',
    why: 'Your decision: off until payments are connected, so no company is blocked by a plan it cannot pay for yet.',
    needs: ['decision', 'code_change'],
    steps: [
      'Connect online payments first (the next item).',
      "Check each company's plan on the Companies page.",
      'In a reviewed change, put SubscriptionGuard back in the global guard list (apps/api/src/global-guards.ts).',
    ],
    cost: null,
    live: () => GLOBAL_GUARDS.some((g) => g.guard === SubscriptionGuard),
  },
  {
    id: 'online-payments',
    name: 'Online payments (Stripe)',
    summary: 'Lets companies pay for their plan by card through Stripe checkout, and keeps plans in step with Stripe.',
    area: 'Plans and payments',
    status: 'off',
    since: null,
    why: 'The Stripe keys are still placeholders, so no payment can be taken.',
    needs: ['outside_setup', 'server_setting', 'cost'],
    steps: [
      'Open and verify a Stripe account for the business.',
      'Create the plans and prices in Stripe.',
      'Set STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET on the API service in Render, and add the M4OS webhook address in Stripe.',
      'Run one checkout in Stripe test mode before going live.',
    ],
    cost: "Stripe's card fee on each payment.",
    live: (env) => {
      const key = (env('STRIPE_SECRET_KEY') ?? '').trim();
      return /^sk_(live|test)_/.test(key) && !key.includes('placeholder');
    },
  },
  {
    id: 'drawing-package-categories',
    name: 'Drawing package names and categories',
    summary: 'Gives each uploaded drawing package a name and files it under a category list per company, such as Structural > Columns.',
    area: 'Drawings',
    status: 'held',
    since: '2026-12-18',
    why: 'Migration 128 is held. Until it is released, packages show their upload file name and no category.',
    needs: ['migration'],
    steps: ['Release migration 128 in a reviewed change (take it off the held list).'],
    cost: null,
    migrations: [128],
    live: () => migrationReleased(128),
  },
  {
    id: 'toolbox-for-everyone',
    name: 'Toolbox open to every project user',
    summary: 'Opens GIS preparation and the other Toolbox tools to every project user, not only you and the technical and BIM team.',
    area: 'Toolbox',
    status: 'off',
    since: '2026-12-03',
    why: 'Kept to you and the technical and BIM team on purpose.',
    needs: ['server_setting'],
    steps: ['Set ENGINEERING_TOOLS_PUBLIC to true on the API service in Render.'],
    cost: null,
    live: (env) => isTrue(env('ENGINEERING_TOOLS_PUBLIC')),
  },
  {
    id: 'reality-capture-for-everyone',
    name: 'Reality Capture for every project user',
    summary: 'Opens BIM + Reality, the camera map, plan registration and the capture library to everyone on a project.',
    area: 'Platform',
    status: 'off',
    since: '2026-12-26',
    why: 'Released to you only while you test it on real project data. Everyone else keeps the earlier Site capture screens.',
    needs: ['server_setting'],
    steps: [
      'Test with one real drawing and IFC model first.',
      'Set REALITY_CAPTURE_PUBLIC to true on the API service in Render.',
    ],
    cost: null,
    live: (env) => isTrue(env('REALITY_CAPTURE_PUBLIC')),
  },
  {
    id: 'cad-workstation-step',
    name: 'CAD workstation step',
    summary: "Sends prepared GIS drawings to the company's AutoCAD workstations for DWG conversion and the official ADM QC.",
    area: 'Toolbox',
    status: 'off',
    since: '2026-12-20',
    why: 'Runs only while its server switch is on, and needs the CAD Agent installed on at least one workstation.',
    needs: ['server_setting', 'outside_setup'],
    steps: [
      'Install the M4OS CAD Agent on at least one AutoCAD workstation and enroll it on the CAD workstations page.',
      'Set CAD_AGENT_ENABLED to true on the API service in Render.',
    ],
    cost: null,
    live: (env) => isTrue(env('CAD_AGENT_ENABLED')),
  },
  {
    id: 'remote-desktop-no-install',
    name: 'Remote desktop with nothing to install',
    summary: 'Remote control of a colleague\'s screen that works without installing any software, replacing the current launcher.',
    area: 'Toolbox',
    status: 'not_built',
    since: '2026-12-17',
    why: 'Your requirement is that users never install software. Today\'s Remote desktop entry launches a tool that needs an install.',
    needs: ['decision', 'code_change'],
    steps: [
      'Choose the approach (browser-only screen sharing with remote control).',
      'Scope it and build it, then retire the current launcher.',
    ],
    cost: null,
  },
  {
    id: 'video-meetings',
    name: 'Huddle video meetings',
    summary: 'Video meetings inside M4OS, with one standing room per project and invites to colleagues.',
    area: 'Huddle and sharing',
    status: 'off',
    since: '2026-12-17',
    why: 'The video server is not connected. It must run outside Render because it needs UDP.',
    needs: ['outside_setup', 'server_setting', 'cost'],
    steps: [
      'Create a LiveKit Cloud project, or run your own LiveKit server.',
      'Set LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET on the API service in Render.',
      'Start one test meeting from Huddle.',
    ],
    cost: "Depends on the LiveKit plan or server chosen; check LiveKit's current pricing first.",
    live: (env) => isSet(env('LIVEKIT_URL')) && isSet(env('LIVEKIT_API_KEY')) && isSet(env('LIVEKIT_API_SECRET')),
  },
  {
    id: 'share-relay',
    name: 'Share files relay server',
    summary: 'Lets live file transfers connect through strict company firewalls (about 1 in 10 fail without it). Stored shares already work.',
    area: 'Huddle and sharing',
    status: 'off',
    since: null,
    why: 'No relay (TURN) server is connected.',
    needs: ['outside_setup', 'server_setting', 'cost'],
    steps: [
      'Run a TURN server (for example coturn) or sign up with a TURN provider.',
      'Set SHARE_TURN_URLS and either SHARE_TURN_SECRET, or SHARE_TURN_USERNAME and SHARE_TURN_CREDENTIAL, on the API service in Render.',
    ],
    cost: 'A small server or a TURN provider plan.',
    live: (env) => isSet(env('SHARE_TURN_URLS')),
  },
  {
    id: 'today-board',
    name: 'Today board (beta)',
    summary: "One board on My calendar with today's tasks, meetings and deadlines, where items can be pushed to another day.",
    area: 'Workforce',
    status: 'off',
    since: '2026-12-05',
    why: 'Released as a beta and kept hidden.',
    needs: ['server_setting'],
    steps: ['Set VITE_TODAY_BOARD to true on the web site in Render and redeploy it (the setting is read when the site is built).'],
    cost: null,
    webFlag: 'VITE_TODAY_BOARD',
  },
  {
    id: 'workforce-screen-captures',
    name: 'Workforce screen captures',
    summary: 'Screenshots and activity from company PCs on the Workforce page, visible to the super admin only.',
    area: 'Workforce',
    status: 'off',
    since: '2026-12-20',
    why: 'Built and live, but nothing captures until the Workforce Agent is installed on each PC.',
    needs: ['outside_setup'],
    steps: [
      'Create an enrollment code under Workforce > Capture PCs.',
      'Install the Windows Workforce Agent on each PC with that code.',
      'Turn screenshots on in the Workforce privacy settings.',
    ],
    cost: null,
  },
  {
    id: 'mail-page',
    name: 'Mail page',
    summary: "Each person's own mailbox inside M4OS (Microsoft 365 or any IMAP and SMTP account), at /mail.",
    area: 'Mail and calendars',
    status: 'off',
    since: '2026-12-10',
    why: 'Runs only while its server switch is on; in pilot.',
    needs: ['server_setting'],
    steps: ['Set MAIL_CENTRE_ENABLED to true on the API service in Render.'],
    cost: null,
    live: (env) => isTrue(env('MAIL_CENTRE_ENABLED')),
  },
  {
    id: 'mail-page-microsoft',
    name: 'Microsoft 365 accounts on the Mail page',
    summary: 'Lets people connect their Microsoft 365 mailbox to the Mail page with a Microsoft sign-in.',
    area: 'Mail and calendars',
    status: 'off',
    since: '2026-12-10',
    why: 'Needs its own Microsoft (Entra) app registration.',
    needs: ['outside_setup', 'server_setting'],
    steps: [
      'Register an app in Microsoft Entra with Mail.ReadWrite, Mail.Send and offline_access (see docs/mail-centre.md).',
      'Set MAIL_MICROSOFT_CLIENT_ID, MAIL_MICROSOFT_CLIENT_SECRET and MAIL_MICROSOFT_REDIRECT_URI on the API service in Render.',
    ],
    cost: null,
    live: (env) => isTrue(env('MAIL_CENTRE_ENABLED')) && isSet(env('MAIL_MICROSOFT_CLIENT_ID')) && isSet(env('MAIL_MICROSOFT_CLIENT_SECRET')),
  },
  {
    id: 'send-from-outlook',
    name: 'Send M4OS emails from your own Outlook',
    summary: "Sends M4OS emails from a person's own Outlook mailbox instead of the shared M4OS sender.",
    area: 'Mail and calendars',
    status: 'off',
    since: null,
    why: 'The Microsoft app registration for it is not set on the server.',
    needs: ['outside_setup', 'server_setting'],
    steps: [
      'Register an app in Microsoft Entra (work and school accounts) with a redirect to the API email-integration callback.',
      'Set MICROSOFT_OAUTH_CLIENT_ID, MICROSOFT_OAUTH_CLIENT_SECRET and MICROSOFT_OAUTH_REDIRECT_URI on the API service in Render.',
    ],
    cost: null,
    live: (env) => isSet(env('MICROSOFT_OAUTH_CLIENT_ID')) && isSet(env('MICROSOFT_OAUTH_CLIENT_SECRET')) && isSet(env('MICROSOFT_OAUTH_REDIRECT_URI')),
  },
  {
    id: 'send-from-gmail',
    name: 'Send M4OS emails from your own Gmail',
    summary: "Sends M4OS emails from a person's own Gmail account instead of the shared M4OS sender.",
    area: 'Mail and calendars',
    status: 'off',
    since: null,
    why: 'The Google app registration for it is not set on the server.',
    needs: ['outside_setup', 'server_setting'],
    steps: [
      'Create an OAuth client in Google Cloud Console with the Gmail send permission and the API callback as redirect.',
      'Set GMAIL_OAUTH_CLIENT_ID, GMAIL_OAUTH_CLIENT_SECRET and GMAIL_OAUTH_REDIRECT_URI on the API service in Render.',
    ],
    cost: null,
    live: (env) => isSet(env('GMAIL_OAUTH_CLIENT_ID')) && isSet(env('GMAIL_OAUTH_CLIENT_SECRET')) && isSet(env('GMAIL_OAUTH_REDIRECT_URI')),
  },
  {
    id: 'outlook-calendar',
    name: 'Outlook calendar connection',
    summary: "Shows a person's Outlook calendar on My calendar and Workforce schedules.",
    area: 'Mail and calendars',
    status: 'off',
    since: null,
    why: 'The Microsoft app registration and its calendar callback are not set on the server.',
    needs: ['outside_setup', 'server_setting'],
    steps: [
      'Add Calendars.Read and the calendar callback to the Microsoft Entra app registration.',
      'Set MICROSOFT_OAUTH_CLIENT_ID and MICROSOFT_CALENDAR_REDIRECT_URI on the API service in Render.',
    ],
    cost: null,
    live: (env) => isSet(env('MICROSOFT_OAUTH_CLIENT_ID')) && isSet(env('MICROSOFT_CALENDAR_REDIRECT_URI')),
  },
  {
    id: 'google-calendar',
    name: 'Google calendar connection',
    summary: "Shows a person's Google calendar on My calendar and Workforce schedules.",
    area: 'Mail and calendars',
    status: 'off',
    since: null,
    why: 'The Google app registration for it is not set on the server.',
    needs: ['outside_setup', 'server_setting'],
    steps: [
      'Create an OAuth client in Google Cloud Console with calendar read access and the API callback as redirect.',
      'Set GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET and GOOGLE_OAUTH_REDIRECT_URI on the API service in Render.',
    ],
    cost: null,
    live: (env) => isSet(env('GOOGLE_OAUTH_CLIENT_ID')) && isSet(env('GOOGLE_OAUTH_REDIRECT_URI')),
  },
  {
    id: 'caldav-calendar',
    name: 'CalDAV calendar connection',
    summary: 'Connects any CalDAV calendar (iCloud, Fastmail, Nextcloud and others) to My calendar.',
    area: 'Mail and calendars',
    status: 'off',
    since: '2026-12-05',
    why: 'Offered only while its server switch is on.',
    needs: ['server_setting'],
    steps: ['Set CALDAV_ENABLED to true on the API service in Render.'],
    cost: null,
    live: (env) => isTrue(env('CALDAV_ENABLED')),
  },
  {
    id: 'smtp-email',
    name: 'Email sending (password resets and alerts)',
    summary: 'Sends password reset emails, invitations and notification emails from M4OS.',
    area: 'Mail and calendars',
    status: 'off',
    since: null,
    why: 'Works only once the mail server settings are filled in; without them, password resets go through an admin.',
    needs: ['outside_setup', 'server_setting'],
    steps: ['Set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD and SMTP_FROM on the API service in Render.'],
    cost: 'Depends on the mail provider chosen.',
    live: (env) => isSet(env('SMTP_HOST')) && isSet(env('SMTP_USER')) && isSet(env('SMTP_PASSWORD')) && isSet(env('SMTP_FROM')),
  },
  {
    id: 'sharepoint-import',
    name: 'SharePoint drawing import',
    summary: 'Imports Site Drawings straight from a SharePoint document library.',
    area: 'Drawings',
    status: 'off',
    since: null,
    why: 'Needs the Microsoft app registration with SharePoint read access.',
    needs: ['outside_setup', 'server_setting'],
    steps: [
      'Give the Microsoft Entra app registration read access to the SharePoint site.',
      'Set MICROSOFT_OAUTH_CLIENT_ID and MICROSOFT_OAUTH_CLIENT_SECRET on the API service in Render, then connect it on the SharePoint integration page.',
    ],
    cost: null,
    live: (env) => isSet(env('MICROSOFT_OAUTH_CLIENT_ID')) && isSet(env('MICROSOFT_OAUTH_CLIENT_SECRET')),
  },
  {
    id: 'extra-ocr',
    name: 'Extra OCR engine (Unlimited OCR)',
    summary: 'A last-resort text reader for hard drawing title blocks, used only when the other OCR engines fail.',
    area: 'Drawings',
    status: 'off',
    since: '2026-12-13',
    why: 'Optional. It needs a GPU server that you run; until then nothing is sent anywhere.',
    needs: ['outside_setup', 'server_setting', 'cost'],
    steps: [
      'Run the Unlimited OCR model on a GPU server with an OpenAI-compatible address.',
      'Set UNLIMITED_OCR_BASE_URL and UNLIMITED_OCR_API_KEY on the AI service in Render.',
    ],
    cost: 'A GPU server.',
  },
  {
    id: 'tracing',
    name: 'Performance tracing',
    summary: 'Records how long each API request and database call takes, to find slow pages.',
    area: 'Platform',
    status: 'off',
    since: null,
    why: 'Off until a tracing service is chosen.',
    needs: ['outside_setup', 'server_setting'],
    steps: ['Choose an OpenTelemetry service and set OTEL_EXPORTER_OTLP_ENDPOINT (and its header) on the API service in Render.'],
    cost: 'Depends on the tracing service chosen; many have a free tier.',
    live: (env) => isSet(env('OTEL_EXPORTER_OTLP_ENDPOINT')),
  },
];

export interface FutureUpdateView extends Omit<FutureUpdate, 'live'> {
  /** true or false when checked on the server; null when there is no switch to read or the web app checks it. */
  onNow: boolean | null;
  checkedBy: 'server' | 'web' | 'none';
}

/** The owner's view: every entry with its live state as a boolean only. */
export function futureUpdatesView(env: (key: string) => string | undefined, items: readonly FutureUpdate[] = FUTURE_UPDATES): FutureUpdateView[] {
  return items.map(({ live, ...item }) => {
    if (live) {
      let onNow = false;
      try { onNow = live(env) === true; } catch { onNow = false; }
      return { ...item, onNow, checkedBy: 'server' as const };
    }
    return { ...item, onNow: null, checkedBy: item.webFlag ? 'web' as const : 'none' as const };
  });
}
