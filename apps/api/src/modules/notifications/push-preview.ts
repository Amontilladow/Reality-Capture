// What a phone or browser lock screen may show. One rule for every push channel (Web Push and native
// Android), so privacy cannot differ between them. The full notification always stays in the signed-in
// M4OS Notification Center; a push is only a signal.
export type PushPreview = 'generic' | 'title' | 'full';
export const PUSH_PREVIEWS: readonly PushPreview[] = ['generic', 'title', 'full'];
export const PUSH_TITLE = 'M4OS';
export const GENERIC_PUSH_BODY = 'You have a new notification.';

export function previewBody(n: { title: string; body?: string | null }, preview: PushPreview): string {
  if (preview === 'title') return n.title;
  if (preview === 'full') return n.body ? `${n.title}\n${n.body}` : n.title;
  return GENERIC_PUSH_BODY;
}
