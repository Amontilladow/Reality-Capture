import { useEffect, useMemo, useState } from 'react';
import { decodeHtmlEntities } from '../lib/html-entities';
import { Link, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../components/layout/PageHeader';
import { InboxSwitch } from '../components/layout/InboxSwitch';
import { Alert } from '../components/ui/Alert';
import { MailBody } from '../components/mail/MailBody';
import { ComposeModal, type ComposeSeed } from '../components/mail/ComposeModal';
import { apiErrorMessage } from '../lib/api/client';
import {
  archiveMailMessage, downloadMailAttachment, getMailMessage, getMailStatus, getMicrosoftAuthorizeUrl, listMailAccounts, listMailFolders,
  listMailMessages, removeMailAccount, trashMailMessage, updateMailMessage,
  type MailFolder, type MailMessageDetail, type MailMessageSummary, type ReplyMode,
} from '../lib/api/mail.api';
import { mailKeys } from '../lib/query-keys';

type Pane = 'folders' | 'list' | 'reader';
type Filter = 'all' | 'unread' | 'starred';
const ROLE_ORDER = ['inbox', 'starred', 'drafts', 'sent', 'archive', 'spam', 'trash', 'other'];
const ROLE_LABEL: Record<string, string> = { inbox: 'Inbox', sent: 'Sent Items', drafts: 'Drafts', trash: 'Trash', spam: 'Spam', archive: 'Archive', starred: 'Important / Starred' };

function when(iso: string): string {
  const d = new Date(iso); const now = new Date();
  return d.toDateString() === now.toDateString() ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString([], { day: 'numeric', month: 'short' });
}
const who = (m: { from: { name?: string; address: string } | null }) => m.from?.name || m.from?.address || '(unknown sender)';
const size = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export default function MailPage() {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const status = useQuery({ queryKey: mailKeys.status(), queryFn: getMailStatus, retry: false, staleTime: 5 * 60_000 });
  const accounts = useQuery({ queryKey: mailKeys.accounts(), queryFn: listMailAccounts, enabled: status.data?.enabled === true });

  const [accountId, setAccountId] = useState<string | null>(null);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [messageId, setMessageId] = useState<string | null>(null);
  const [pane, setPane] = useState<Pane>('folders');
  const [filter, setFilter] = useState<Filter>('all');
  const [searchInput, setSearchInput] = useState(''); const [search, setSearch] = useState('');
  const [compose, setCompose] = useState<ComposeSeed | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'danger' | 'info'; text: string } | null>(null);

  // Result of the Microsoft sign-in redirect (?microsoft=connected|declined|failed).
  useEffect(() => {
    const r = params.get('microsoft');
    if (!r) return;
    setNotice(r === 'connected' ? { tone: 'success', text: 'Microsoft 365 account connected.' } : r === 'declined' ? { tone: 'info', text: 'Microsoft sign-in was cancelled.' } : { tone: 'danger', text: 'Could not connect the Microsoft account. Your administrator may need to approve the app.' });
    if (r === 'connected') void qc.invalidateQueries({ queryKey: mailKeys.accounts() });
    params.delete('microsoft'); setParams(params, { replace: true });
  }, [params, setParams, qc]);

  useEffect(() => { const t = setTimeout(() => setSearch(searchInput.trim()), 350); return () => clearTimeout(t); }, [searchInput]);
  useEffect(() => { if (!accountId && accounts.data?.length) setAccountId(accounts.data[0].id); }, [accounts.data, accountId]);
  useEffect(() => { setFolderId(null); setMessageId(null); setPane('list'); }, [accountId]);

  const account = accounts.data?.find((a) => a.id === accountId) ?? null;
  const folders = useQuery({ queryKey: ['mail-folders', accountId], queryFn: () => listMailFolders(accountId!), enabled: !!accountId, retry: false });
  const sortedFolders = useMemo(() => [...(folders.data ?? [])].sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) || a.name.localeCompare(b.name)), [folders.data]);
  useEffect(() => { if (!folderId && sortedFolders.length) setFolderId((sortedFolders.find((f) => f.role === 'inbox') ?? sortedFolders[0]).id); }, [sortedFolders, folderId]);

  const list = useInfiniteQuery({
    queryKey: ['mail-messages', accountId, folderId, filter, search],
    queryFn: ({ pageParam }) => listMailMessages(accountId!, { folderId: folderId!, search, unread: filter === 'unread', starred: filter === 'starred', cursor: pageParam }),
    initialPageParam: undefined as string | undefined, getNextPageParam: (p) => p.nextCursor ?? undefined, enabled: !!accountId && !!folderId, retry: false,
  });
  const messages = list.data?.pages.flatMap((p) => p.messages) ?? [];
  const detail = useQuery({ queryKey: ['mail-message', accountId, messageId], queryFn: () => getMailMessage(accountId!, messageId!), enabled: !!accountId && !!messageId, retry: false });

  const refresh = () => { void qc.invalidateQueries({ queryKey: ['mail-messages', accountId] }); void qc.invalidateQueries({ queryKey: ['mail-folders', accountId] }); };
  const mark = useMutation({ mutationFn: (v: { id: string; b: { isRead?: boolean; isStarred?: boolean } }) => updateMailMessage(accountId!, v.id, v.b), onSuccess: (_r, v) => { void qc.invalidateQueries({ queryKey: ['mail-message', accountId, v.id] }); refresh(); } });
  const move = useMutation({ mutationFn: async (v: { id: string; kind: 'archive' | 'trash' }) => { if (v.kind === 'archive') await archiveMailMessage(accountId!, v.id); else await trashMailMessage(accountId!, v.id); }, onSuccess: (_r, v) => { setMessageId(null); setPane('list'); setNotice({ tone: 'success', text: v.kind === 'archive' ? 'Message archived.' : 'Message moved to Trash.' }); refresh(); }, onError: (e) => setNotice({ tone: 'danger', text: apiErrorMessage(e) }) });
  const disconnect = useMutation({ mutationFn: () => removeMailAccount(accountId!), onSuccess: () => { setAccountId(null); setNotice({ tone: 'success', text: 'Account disconnected and its saved credentials deleted.' }); void qc.invalidateQueries({ queryKey: mailKeys.accounts() }); } });
  const reconnect = useMutation({ mutationFn: getMicrosoftAuthorizeUrl, onSuccess: (r) => window.location.assign(r.url) });

  const open = (m: MailMessageSummary) => { setMessageId(m.id); setPane('reader'); if (!m.isRead) mark.mutate({ id: m.id, b: { isRead: true } }); };
  const startCompose = (mode: ReplyMode | 'new', original?: MailMessageDetail) => account && setCompose({ mode, original, ownEmail: account.email });

  if (status.isLoading) return <div className="p-4 sm:p-6 text-sm text-ink-500">Loading…</div>;
  if (!status.data?.enabled) {
    return (<><PageHeader eyebrow="Email" title="Inbox" /><div className="p-4 sm:p-6"><Alert tone="info">Mail Centre is not enabled for this workspace yet.</Alert></div></>);
  }

  const needsReconnect = account?.status === 'authorization_required' || (folders.error as { response?: { data?: { error?: { code?: string } } } } | null)?.response?.data?.error?.code === 'MAIL_AUTHORIZATION_REQUIRED';
  const d = detail.data;

  return (
    <div className="flex flex-col h-[calc(100dvh-3.5rem)] md:h-screen">
      <PageHeader eyebrow="Email" title="Inbox" subtitle={account ? account.email : 'Your email accounts, in one place'}
        actions={<div className="flex flex-wrap items-center gap-2"><InboxSwitch /><button type="button" className="btn-primary" onClick={() => startCompose('new')} disabled={!account || needsReconnect}>Compose</button></div>} />
      {notice && <div className="px-4 sm:px-6 pt-4"><Alert tone={notice.tone}>{notice.text} <button type="button" className="underline ml-2" onClick={() => setNotice(null)}>Dismiss</button></Alert></div>}

      {!accounts.isLoading && !accounts.data?.length ? (
        <div className="p-4 sm:p-6 max-w-xl space-y-4">
          <h2 className="text-lg font-bold text-ink-100">Connect your first email account</h2>
          <p className="text-sm text-ink-300">Read and send email from your own Microsoft 365, Gmail or IMAP mailbox without leaving M4OS. Only you can see your mailbox; administrators cannot.</p>
          <Link to="/projects/email-settings" className="btn-primary">Add account</Link>
        </div>
      ) : (
        <div className="flex-1 min-h-0 grid lg:grid-cols-[17rem_22rem_1fr] md:grid-cols-[14rem_1fr]">
          {/* Panel A: accounts and folders */}
          <aside className={`${pane === 'folders' ? 'block' : 'hidden'} md:block border-r border-base-600/60 overflow-y-auto p-4 space-y-4`} aria-label="Accounts and folders">
            <div>
              <div className="text-xs font-medium text-ink-500 mb-2 px-2">My accounts</div>
              {accounts.data?.map((a) => (
                <button key={a.id} type="button" onClick={() => setAccountId(a.id)} aria-current={a.id === accountId} className={`w-full text-left px-2 py-2 rounded-lg text-sm truncate ${a.id === accountId ? 'bg-base-700 text-ink-100' : 'text-ink-300 hover:bg-base-800'}`}>
                  {a.label || a.email}{a.status !== 'connected' && <span className="ml-2 text-warn text-xs">needs attention</span>}
                </button>
              ))}
              <Link to="/projects/email-settings" className="btn-ghost w-full justify-start mt-2">+ Add or manage accounts</Link>
            </div>
            <div>
              <div className="text-xs font-medium text-ink-500 mb-2 px-2">Folders</div>
              {folders.isLoading && <div className="px-2 text-sm text-ink-500">Loading…</div>}
              {sortedFolders.map((f: MailFolder) => (
                <button key={f.id} type="button" onClick={() => { setFolderId(f.id); setMessageId(null); setPane('list'); }} aria-current={f.id === folderId} className={`w-full flex items-center justify-between gap-2 px-2 py-2 rounded-lg text-sm ${f.id === folderId ? 'bg-base-700 text-ink-100' : 'text-ink-300 hover:bg-base-800'}`}>
                  <span className="truncate">{ROLE_LABEL[f.role] ?? decodeHtmlEntities(f.name)}</span>
                  {f.unread > 0 && <span className="text-xs rounded-full bg-signal text-on-signal px-2 py-0">{f.unread}</span>}
                </button>
              ))}
            </div>
            {account && <button type="button" className="btn-danger w-full" disabled={disconnect.isPending} onClick={() => { if (window.confirm(`Disconnect ${account.email}? M4OS will delete its saved access. Your mailbox itself is not changed.`)) disconnect.mutate(); }}>Disconnect account</button>}
          </aside>

          {/* Panel B: message list */}
          <section className={`${pane === 'list' ? 'flex' : 'hidden'} ${pane === 'reader' ? 'md:hidden' : 'md:flex'} lg:flex flex-col min-h-0 border-r border-base-600/60`} aria-label="Messages">
            <div className="p-4 space-y-2 border-b border-base-600/60">
              <button type="button" className="md:hidden text-sm text-ink-300" onClick={() => setPane('folders')}>← Folders</button>
              <input type="search" className="field-input" placeholder="Search mail" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} aria-label="Search mail" />
              <div className="flex gap-2" role="group" aria-label="Filter">
                {(['all', 'unread', 'starred'] as Filter[]).map((f) => (<button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)} className={filter === f ? 'btn-primary' : 'btn-secondary'}>{f === 'all' ? 'All' : f === 'unread' ? 'Unread' : 'Starred'}</button>))}
              </div>
            </div>
            <div className="flex-1 overflow-y-auto">
              {needsReconnect && (
                <div className="p-4"><Alert tone="warning">This account needs to be reconnected.{' '}
                  {account?.provider === 'microsoft' ? <button type="button" className="underline" onClick={() => reconnect.mutate()}>Reconnect</button> : account?.provider === 'openinbox' ? 'Disconnect it and add it again with a new OpenInbox API key.' : 'Disconnect it and add it again with a fresh app password.'}</Alert></div>
              )}
              {list.error && !needsReconnect ? <div className="p-4"><Alert tone="danger">{apiErrorMessage(list.error)}</Alert></div> : null}
              {list.isLoading && <div className="p-4 text-sm text-ink-500">Loading messages…</div>}
              {!list.isLoading && !list.error && messages.length === 0 && <div className="p-4 text-sm text-ink-500">No messages here.</div>}
              <ul>
                {messages.map((m) => (
                  <li key={m.id}>
                    <button type="button" onClick={() => open(m)} aria-current={m.id === messageId} className={`w-full text-left px-4 py-4 border-b border-base-600/40 ${m.id === messageId ? 'bg-base-700' : 'hover:bg-base-800'}`}>
                      <div className="flex items-center justify-between gap-2">
                        <span className={`truncate text-sm ${m.isRead ? 'text-ink-300' : 'font-semibold text-ink-100'}`}>{who(m)}</span>
                        <span className="text-xs text-ink-500 shrink-0">{when(m.receivedAt)}</span>
                      </div>
                      <div className={`truncate text-sm ${m.isRead ? 'text-ink-300' : 'text-ink-100'}`}>{m.isStarred ? '★ ' : ''}{m.hasAttachments ? '📎 ' : ''}{m.subject || '(no subject)'}</div>
                      {m.preview && <div className="truncate text-xs text-ink-500">{m.preview}</div>}
                    </button>
                  </li>
                ))}
              </ul>
              {list.hasNextPage && <div className="p-4"><button type="button" className="btn-secondary w-full" onClick={() => list.fetchNextPage()} disabled={list.isFetchingNextPage}>{list.isFetchingNextPage ? 'Loading…' : 'Load more'}</button></div>}
            </div>
          </section>

          {/* Panel C: reader */}
          <article className={`${pane === 'reader' ? 'flex' : 'hidden'} ${pane === 'reader' ? 'md:flex' : 'md:hidden'} lg:flex flex-col min-h-0 overflow-y-auto`} aria-label="Message">
            {!messageId && <div className="hidden lg:grid place-items-center flex-1 text-sm text-ink-500">Select a message to read it.</div>}
            {messageId && (
              <div className="p-4 sm:p-6 space-y-4">
                <button type="button" className="lg:hidden text-sm text-ink-300" onClick={() => setPane('list')}>← Messages</button>
                {detail.isLoading && <div className="text-sm text-ink-500">Loading…</div>}
                {detail.error ? <Alert tone="danger">{apiErrorMessage(detail.error)}</Alert> : null}
                {d && (
                  <>
                    <h2 className="text-lg font-bold text-ink-100 break-words">{d.subject || '(no subject)'}</h2>
                    <div className="text-sm text-ink-300 space-y-0">
                      <div><span className="text-ink-500">From </span>{d.from ? `${d.from.name ? d.from.name + ' ' : ''}<${d.from.address}>` : 'unknown'}</div>
                      {d.to.length > 0 && <div className="break-words"><span className="text-ink-500">To </span>{d.to.map((a) => a.address).join(', ')}</div>}
                      {d.cc.length > 0 && <div className="break-words"><span className="text-ink-500">Cc </span>{d.cc.map((a) => a.address).join(', ')}</div>}
                      <div className="text-ink-500">{new Date(d.receivedAt).toLocaleString()}</div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className="btn-secondary" onClick={() => startCompose('reply', d)}>Reply</button>
                      <button type="button" className="btn-secondary" onClick={() => startCompose('replyAll', d)}>Reply all</button>
                      <button type="button" className="btn-secondary" onClick={() => startCompose('forward', d)}>Forward</button>
                      <button type="button" className="btn-secondary" onClick={() => mark.mutate({ id: d.id, b: { isStarred: !d.isStarred } })}>{d.isStarred ? 'Unstar' : 'Star'}</button>
                      <button type="button" className="btn-secondary" onClick={() => { mark.mutate({ id: d.id, b: { isRead: false } }); setPane('list'); }}>Mark unread</button>
                      <button type="button" className="btn-secondary" onClick={() => move.mutate({ id: d.id, kind: 'archive' })}>Archive</button>
                      <button type="button" className="btn-danger" onClick={() => move.mutate({ id: d.id, kind: 'trash' })}>Delete</button>
                    </div>
                    <MailBody html={d.bodyHtml} text={d.bodyText} />
                    {d.attachments.length > 0 && (
                      <div>
                        <div className="text-xs font-medium text-ink-500 mb-2">Attachments</div>
                        <ul className="flex flex-wrap gap-2">
                          {d.attachments.map((a) => (
                            <li key={a.id}><button type="button" className="btn-secondary" onClick={() => downloadMailAttachment(accountId!, d.id, a).catch((e) => setNotice({ tone: 'danger', text: apiErrorMessage(e) }))}>📎 {a.name} · {size(a.size)}</button></li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </article>
        </div>
      )}

      <ComposeModal accountId={accountId ?? ''} seed={compose} onClose={() => setCompose(null)} onDone={(t) => { setCompose(null); setNotice({ tone: 'success', text: t }); refresh(); }} />
    </div>
  );
}
