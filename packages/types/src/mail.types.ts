// Personal mailbox (the Mail module), shared by the API and the web client.
export const MAIL_FOLDER_ROLES = ['inbox', 'sent', 'drafts', 'trash', 'spam', 'archive', 'starred', 'other'] as const;
export type MailFolderRole = typeof MAIL_FOLDER_ROLES[number];
