import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../components/layout/PageHeader';
import { InboxSwitch } from '../components/layout/InboxSwitch';
import { Modal } from '../components/ui/Modal';
import {
  listInbox, listSent, getThread, sendMessage, replyToThread, markThreadRead,
  snippetOf, type ThreadSummary,
} from '../lib/api/messaging.api';
import { listUsers, type CompanyUser } from '../lib/api/users.api';
import { listProjects } from '../lib/api/projects.api';
import { EmailHistoryList } from '../components/email/EmailHistoryList';
import { useAuthStore } from '../store/auth.store';
import { Listbox } from '../components/ui/Listbox';
import { timeAgo } from '../lib/format';
import { apiErrorMessage } from '../lib/api/client';
import { messageKeys } from '../lib/query-keys';


function userLabel(u: CompanyUser): string {
  const name = [u.firstName, u.lastName].filter(Boolean).join(' ');
  return name ? `${name} (${u.email})` : u.email;
}

export default function MessagesPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const threadId = searchParams.get('threadId');
  const [tab, setTab] = useState<'inbox' | 'sent' | 'email'>('inbox');
  const [composeOpen, setComposeOpen] = useState(false);
  const [replyBody, setReplyBody] = useState('');
  const [emailHistoryProjectId, setEmailHistoryProjectId] = useState('');
  const queryClient = useQueryClient();

  const projectsQuery = useQuery({
    queryKey: ['projects-for-email-history'],
    queryFn: () => listProjects({ perPage: 200 }),
    enabled: tab === 'email',
  });

  const inboxQuery = useQuery({
    queryKey: ['messages-inbox'],
    queryFn: () => listInbox({ perPage: 100 }),
    enabled: tab === 'inbox' && !threadId,
  });

  const sentQuery = useQuery({
    queryKey: ['messages-sent'],
    queryFn: () => listSent({ perPage: 100 }),
    enabled: tab === 'sent' && !threadId,
  });

  const threadQuery = useQuery({
    queryKey: ['messages-thread', threadId],
    queryFn: () => getThread(threadId as string),
    enabled: Boolean(threadId),
  });

  const markReadMutation = useMutation({
    mutationFn: (id: string) => markThreadRead(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: messageKeys.unreadCount() });
      queryClient.invalidateQueries({ queryKey: ['messages-inbox'] });
      queryClient.invalidateQueries({ queryKey: messageKeys.inboxPreview() });
    },
  });

  const replyMutation = useMutation({
    mutationFn: (body: string) => replyToThread(threadId as string, body),
    onSuccess: () => {
      setReplyBody('');
      queryClient.invalidateQueries({ queryKey: ['messages-thread', threadId] });
    },
  });

  function openThread(t: ThreadSummary) {
    if (t.unread) markReadMutation.mutate(t.threadId);
    setSearchParams({ threadId: t.threadId });
  }

  function closeThread() {
    const next = new URLSearchParams(searchParams);
    next.delete('threadId');
    setSearchParams(next);
  }

  function submitReply(e: FormEvent) {
    e.preventDefault();
    if (!replyBody.trim()) return;
    replyMutation.mutate(replyBody.trim());
  }

  if (threadId) {
    const messages = threadQuery.data ?? [];
    return (
      <>
        <PageHeader
          eyebrow="Inbox · Team messages"
          title={messages[0]?.subject ?? 'Thread'}
          actions={
            <button onClick={closeThread} className="btn-ghost ">
              Back to inbox
            </button>
          }
        />
        <div className="p-4 sm:p-6 space-y-4 max-w-3xl">
          {threadQuery.isLoading && <div className="text-sm text-ink-500">Loading…</div>}

          {!threadQuery.isLoading && messages.length === 0 && (
            <div className="tick-frame panel p-12 text-center text-sm text-ink-500">
              This thread has no messages.
            </div>
          )}

          {messages.length > 0 && (
            <div className="space-y-4">
              {messages.map((m) => (
                <div key={m.id} className="tick-frame panel p-4">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-sm font-medium">{m.fromUserName ?? 'Unknown sender'}</span>
                    <span className="text-xs font-mono text-ink-500">{timeAgo(m.createdAt)}</span>
                  </div>
                  <div className="text-sm text-ink-300 whitespace-pre-wrap">{m.body}</div>
                </div>
              ))}
            </div>
          )}

          <form onSubmit={submitReply} className="tick-frame panel p-4 space-y-2">
            <textarea
              className="field-input w-full min-h-[80px]"
              placeholder="Write a reply…"
              value={replyBody}
              onChange={(e) => setReplyBody(e.target.value)}
            />
            {replyMutation.isError && <p className="field-error">{apiErrorMessage(replyMutation.error)}</p>}
            <div className="flex justify-end">
              <button type="submit" className="btn-primary" disabled={replyMutation.isPending || !replyBody.trim()}>
                {replyMutation.isPending ? 'Sending…' : 'Reply'}
              </button>
            </div>
          </form>
        </div>
      </>
    );
  }

  const activeQuery = tab === 'inbox' ? inboxQuery : tab === 'sent' ? sentQuery : null;
  const rows = activeQuery?.data?.data ?? [];
  const projects = projectsQuery.data?.data ?? [];

  return (
    <>
      <PageHeader
        eyebrow="Team messages"
        title="Inbox"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <InboxSwitch />
            <button onClick={() => setComposeOpen(true)} className="btn-primary">
              + Compose
            </button>
          </div>
        }
      />

      <div className="p-4 sm:p-6 space-y-4">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setTab('inbox')}
            className={`px-4 py-2 rounded text-sm ${tab === 'inbox' ? 'bg-signal text-on-signal' : 'text-ink-300 hover:bg-base-700'}`}
          >
            Inbox
          </button>
          <button
            onClick={() => setTab('sent')}
            className={`px-4 py-2 rounded text-sm ${tab === 'sent' ? 'bg-signal text-on-signal' : 'text-ink-300 hover:bg-base-700'}`}
          >
            Sent
          </button>
          <button
            onClick={() => setTab('email')}
            className={`px-4 py-2 rounded text-sm ${tab === 'email' ? 'bg-signal text-on-signal' : 'text-ink-300 hover:bg-base-700'}`}
          >
            Email History
          </button>
        </div>

        {tab === 'email' ? (
          <div className="space-y-4">
            <Listbox aria-label="Project"
              className="field-input w-full max-w-sm"
              value={emailHistoryProjectId}
              onChange={(e) => setEmailHistoryProjectId(e.target.value)}
            >
              <option value="">Select a project…</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Listbox>

            {projectsQuery.isLoading && <div className="text-sm text-ink-500">Loading projects…</div>}

            {emailHistoryProjectId ? (
              <EmailHistoryList projectId={emailHistoryProjectId} />
            ) : (
              !projectsQuery.isLoading && (
                <div className="tick-frame panel p-12 text-center text-sm text-ink-500">
                  Pick a project above to see its email history.
                </div>
              )
            )}
          </div>
        ) : (
          <>
            {activeQuery?.isLoading && <div className="text-sm text-ink-500">Loading…</div>}

            {!activeQuery?.isLoading && rows.length === 0 && (
              <div className="tick-frame panel p-12 text-center text-sm text-ink-500">
                {tab === 'inbox' ? 'No messages yet.' : 'No sent messages yet.'}
              </div>
            )}

            {rows.length > 0 && (
              <div className="panel tick-frame overflow-hidden">
                {rows.map((t) => (
                  <button
                    key={t.threadId}
                    onClick={() => openThread(t)}
                    className={`block w-full text-left px-4 py-4 border-b border-base-700/60 last:border-0 hover:bg-base-700 transition-colors ${
                      t.unread ? 'bg-blueprint/5' : ''
                    }`}
                  >
                    <div className="flex items-start gap-4">
                      {t.unread && <span className="w-1.5 h-1.5 rounded-full bg-blueprint mt-2 shrink-0" />}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className={`text-sm truncate ${t.unread ? 'text-ink-100 font-semibold' : 'text-ink-300'}`}>
                            {t.fromUserName ?? 'Unknown'}
                          </span>
                          <span className="text-xs font-mono text-ink-500 shrink-0">{timeAgo(t.createdAt)}</span>
                        </div>
                        <div className={`text-sm truncate ${t.unread ? 'text-ink-100 font-medium' : 'text-ink-300'}`}>
                          {t.subject}
                        </div>
                        <div className="text-xs text-ink-500 truncate mt-0">{snippetOf(t)}</div>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      <ComposeModal open={composeOpen} onClose={() => setComposeOpen(false)} />
    </>
  );
}

function ComposeModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [recipients, setRecipients] = useState<string[]>([]);
  const queryClient = useQueryClient();
  const currentUser = useAuthStore((s) => s.user);

  const usersQuery = useQuery({
    queryKey: ['company-users-for-messaging'],
    queryFn: () => listUsers(),
    enabled: open,
  });

  const sendMutation = useMutation({
    mutationFn: () =>
      sendMessage({ subject: subject.trim(), body: body.trim(), recipientUserIds: recipients }),
    onSuccess: () => {
      setSubject('');
      setBody('');
      setRecipients([]);
      queryClient.invalidateQueries({ queryKey: ['messages-inbox'] });
      queryClient.invalidateQueries({ queryKey: ['messages-sent'] });
      onClose();
    },
  });

  function toggleRecipient(id: string) {
    setRecipients((prev) => (prev.includes(id) ? prev.filter((r) => r !== id) : [...prev, id]));
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!subject.trim() || !body.trim() || recipients.length === 0) return;
    sendMutation.mutate();
  }

  const candidates = (usersQuery.data?.data ?? []).filter((u) => u.id !== currentUser?.id);

  return (
    <Modal open={open} onClose={onClose} title="Compose message" wide>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="text-xs text-ink-500 block mb-2">Recipients</label>
          {usersQuery.isLoading && <div className="text-sm text-ink-500">Loading users…</div>}
          <div className="max-h-40 overflow-y-auto tick-frame panel p-2 space-y-2">
            {candidates.map((u) => (
              <label
                key={u.id}
                className="flex items-center gap-2 px-2 py-2 rounded hover:bg-base-700 cursor-pointer text-sm"
              >
                <input
                  type="checkbox"
                  checked={recipients.includes(u.id)}
                  onChange={() => toggleRecipient(u.id)}
                />
                {userLabel(u)}
              </label>
            ))}
            {!usersQuery.isLoading && candidates.length === 0 && (
              <div className="text-sm text-ink-500 px-2 py-2">No other users to message.</div>
            )}
          </div>
        </div>

        <div>
          <label className="text-xs text-ink-500 block mb-2">Subject</label>
          <input className="field-input w-full" value={subject} onChange={(e) => setSubject(e.target.value)} />
        </div>

        <div>
          <label className="text-xs text-ink-500 block mb-2">Message</label>
          <textarea
            className="field-input w-full min-h-[120px]"
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
        </div>

        {sendMutation.isError && <p className="field-error">{apiErrorMessage(sendMutation.error)}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn-ghost">
            Cancel
          </button>
          <button
            type="submit"
            className="btn-primary"
            disabled={sendMutation.isPending || !subject.trim() || !body.trim() || recipients.length === 0}
          >
            {sendMutation.isPending ? 'Sending…' : 'Send'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
