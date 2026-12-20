import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../../components/layout/PageHeader';
import { Pagination } from '../../components/ui/Pagination';
import { Modal } from '../../components/ui/Modal';
import { Listbox } from '../../components/ui/Listbox';
import { NamePrompt } from '../../components/ui/NamePrompt';
import { usePage } from '../../lib/hooks/use-page';
import { apiErrorMessage } from '../../lib/api/client';
import { confirmDialog } from '../../store/confirm.store';
import { getPlatformOwnerStatus } from '../../lib/api/platform-owner.api';
import { formatBytes } from '../../lib/format';
import { RegisterList, RegisterRow, registerDate } from '../../components/ui/Register';
import { Menu } from '../../components/ui/Menu';
import {
  createLibraryCategory, deleteLibraryDocument, downloadLibraryDocument, eraseLibraryDocument, getLibraryDocument, getLibraryDocumentUrl, getLibraryHistory,
  getLibraryUsage, listLibraryCategories, listLibraryDocuments, restoreLibraryDocument, updateLibraryDocument, uploadLibraryDocument,
  uploadLibraryVersion, type LibraryDocument,
} from '../../lib/api/library.api';
import { FileViewerModal, type FileViewerSource } from '../../components/file-viewer/FileViewerModal';
import { detectFileKind } from '../../components/file-viewer/fileKind';
import { ShareQrModal } from '../../components/qr/ShareQrModal';
import { useDebouncedValue } from '../../lib/hooks/use-debounced-value';

const ACCEPT = '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.md,.csv,.rtf,.odt,.ods,.odp,.epub,.png,.jpg,.jpeg,.webp,.gif,.dwg,.dxf,.ifc,.zip';
const parseTags = (s: string) => s.split(',').map((t) => t.trim()).filter(Boolean);
const fmtDate = (s: string) => new Date(s).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
const ext = (name: string) => (name.includes('.') ? name.split('.').pop()!.toUpperCase() : '—');

export default function EngineeringLibraryPage() {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search);
  const [categoryId, setCategoryId] = useState('');
  const [tag, setTag] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [editing, setEditing] = useState<LibraryDocument | null>(null);
  const [sharing, setSharing] = useState<LibraryDocument | null>(null);
  const [detail, setDetail] = useState<LibraryDocument | null>(null);
  const [error, setError] = useState('');
  const [newCategory, setNewCategory] = useState(false);
  const [viewing, setViewing] = useState<FileViewerSource | null>(null);
  const openViewer = (d: LibraryDocument) => setViewing({
    filename: d.originalFilename,
    mimeType: d.mimeType,
    getUrl: async () => (await getLibraryDocumentUrl(d.id)).url,
    onDownload: () => act.mutate(() => downloadLibraryDocument(d.id)),
  });

  const owner = useQuery({ queryKey: ['platform-owner'], queryFn: getPlatformOwnerStatus, staleTime: 60_000 });
  const isOwner = owner.data?.isOwner === true;
  const categories = useQuery({ queryKey: ['library', 'categories'], queryFn: listLibraryCategories });
  const usage = useQuery({ queryKey: ['library', 'usage'], queryFn: getLibraryUsage });
  const [page, setPage] = usePage(['library', debouncedSearch, categoryId, tag, showDeleted]);
  const docs = useQuery({
    queryKey: ['library', 'documents', debouncedSearch, categoryId, tag, showDeleted, page],
    queryFn: () => listLibraryDocuments({ search: debouncedSearch || undefined, categoryId: categoryId || undefined, tag: tag || undefined, includeDeleted: isOwner && showDeleted, page, perPage: 25 }),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['library'] });
  const act = useMutation({ mutationFn: (fn: () => Promise<unknown>) => fn(), onSuccess: refresh, onError: (e) => setError(apiErrorMessage(e)) });

  async function removeDoc(d: LibraryDocument) {
    if (await confirmDialog({ message: `Delete "${d.title}"? It is hidden from the team and can be restored or permanently erased from the deleted list.`, tone: 'danger' })) act.mutate(() => deleteLibraryDocument(d.id));
  }
  async function eraseDoc(d: LibraryDocument) {
    if (await confirmDialog({ message: `Permanently erase "${d.title}"? Every version of the file is removed from storage. This cannot be undone.`, confirmLabel: 'Erase permanently', tone: 'danger' })) act.mutate(() => eraseLibraryDocument(d.id));
  }

  const rows = docs.data?.data ?? [];
  const forbidden = docs.isError && /project team/i.test(apiErrorMessage(docs.error));

  return (
    <>
      <PageHeader
        eyebrow="Project files"
        title="Library"
        subtitle="Books, standards, manuals and references shared by the project team"
        actions={<button onClick={() => setUploadOpen(true)} className="btn-primary">+ Add to library</button>}
      />
      <div className="p-4 sm:p-6 space-y-4">
        {error && <p className="field-error" role="alert">{error}</p>}
        {usage.data && (
          <div className="flex flex-wrap gap-4 text-xs text-ink-500">
            <span>{usage.data.documents} document{usage.data.documents === 1 ? '' : 's'}</span>
            <span>{formatBytes(usage.data.bytesUsed)} stored</span>
            <span>Up to {formatBytes(usage.data.maxFileBytes)} per file</span>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-4">
          <input aria-label="Search the library" className="field-input w-full sm:w-80" placeholder="Search title, description or file name" value={search} onChange={(e) => setSearch(e.target.value)} />
          <Listbox aria-label="Category" className="field-input w-auto" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">All categories</option>
            {(categories.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name} ({c.documentCount})</option>)}
          </Listbox>
          <input aria-label="Filter by tag" className="field-input w-40" placeholder="Tag" value={tag} onChange={(e) => setTag(e.target.value)} />
          {isOwner && (
            <>
              <label className="flex items-center gap-2 text-xs text-ink-500"><input type="checkbox" checked={showDeleted} onChange={(e) => setShowDeleted(e.target.checked)} /> Show deleted</label>
              <button onClick={() => setNewCategory(true)} className="btn-secondary">+ Category</button>
            </>
          )}
        </div>

        {forbidden && <div className="tick-frame panel p-12 text-center text-sm text-ink-500">The Engineering Library is available to project team members. Ask a project lead to add you to a project.</div>}
        {docs.isLoading && <div className="text-sm text-ink-500">Loading…</div>}
        {!forbidden && !docs.isLoading && rows.length === 0 && (
          <div className="tick-frame panel p-12 text-center text-sm text-ink-500">Nothing here yet. Add a book, standard or manual to start the library.</div>
        )}

        {rows.length > 0 && (
          <>
          <div className="md:hidden">
            <RegisterList label="Library">
              {rows.map((d) => {
                const viewable = !d.deletedAt && detectFileKind({ filename: d.originalFilename, mimeType: d.mimeType }) !== 'unsupported';
                const items = [
                  ...(viewable ? [{ label: 'View', onSelect: () => openViewer(d) }] : []),
                  ...(!d.deletedAt ? [
                    { label: 'Download', onSelect: () => act.mutate(() => downloadLibraryDocument(d.id)) },
                    { label: 'Share with QR', onSelect: () => setSharing(d) },
                    { label: 'Rename', onSelect: () => setEditing(d) },
                    { label: 'Versions and activity', onSelect: () => setDetail(d) },
                  ] : []),
                  ...(isOwner && !d.deletedAt ? [{ label: 'Delete', danger: true, onSelect: () => void removeDoc(d) }] : []),
                  ...(isOwner && d.deletedAt ? [
                    { label: 'Restore', onSelect: () => act.mutate(() => restoreLibraryDocument(d.id)) },
                    { label: 'Erase', danger: true, onSelect: () => void eraseDoc(d) },
                  ] : []),
                ];
                return (
                  <RegisterRow
                    key={d.id}
                    code={d.deletedAt ? 'DEL' : ext(d.originalFilename)} codeLabel={d.deletedAt ? 'Deleted' : `${ext(d.originalFilename)} file`} tone={d.deletedAt ? 'neutral' : 'info'}
                    number={d.categoryName ?? d.originalFilename} title={d.title}
                    meta={{ top: d.currentVersion > 1 ? `v${d.currentVersion}` : formatBytes(d.sizeBytes), bottom: registerDate(d.createdAt) }}
                    onOpen={() => (viewable ? openViewer(d) : setDetail(d))}
                    trailing={items.length > 0 ? <Menu label={`Actions for ${d.title}`} buttonClassName="btn-ghost !px-2" buttonContent={<span aria-hidden="true">⋯</span>} sections={[{ items }]} /> : undefined}
                  />
                );
              })}
            </RegisterList>
          </div>
          <div className="hidden md:block panel tick-frame overflow-x-auto" tabIndex={0}>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-ink-500 border-b border-base-600">
                  <th className="px-4 py-2 font-medium">Title</th>
                  <th className="px-4 py-2 font-medium">Category</th>
                  <th className="px-4 py-2 font-medium">Format</th>
                  <th className="px-4 py-2 font-medium">Size</th>
                  <th className="px-4 py-2 font-medium">Added by</th>
                  <th className="px-4 py-2 font-medium">Date</th>
                  <th className="px-4 py-2 font-medium" />
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => (
                  <tr key={d.id} className={`border-b border-base-700/60 last:border-0 hover:bg-base-700 ${d.deletedAt ? 'opacity-60' : ''}`}>
                    <td className="px-4 py-2">
                      <button className="text-left text-blueprint hover:text-blueprint-hover" onClick={() => setDetail(d)}>{d.title}</button>
                      {d.deletedAt && <span className="badge ml-2 bg-base-700 text-ink-500">Deleted</span>}
                      <div className="text-xs text-ink-500 truncate max-w-md">{d.originalFilename}{d.tags.length > 0 ? ` · ${d.tags.join(', ')}` : ''}</div>
                    </td>
                    <td className="px-4 py-2 text-ink-300">{d.categoryName ?? '—'}</td>
                    <td className="px-4 py-2 text-ink-300">{ext(d.originalFilename)}{d.currentVersion > 1 ? ` · v${d.currentVersion}` : ''}</td>
                    <td className="px-4 py-2 text-ink-300">{formatBytes(d.sizeBytes)}</td>
                    <td className="px-4 py-2 text-ink-500">{d.uploadedByName ?? '—'}</td>
                    <td className="px-4 py-2 text-ink-500">{fmtDate(d.createdAt)}</td>
                    <td className="px-4 py-2 text-right whitespace-nowrap">
                      {!d.deletedAt && detectFileKind({ filename: d.originalFilename, mimeType: d.mimeType }) !== 'unsupported' && (
                        <button className="btn-ghost !px-2 !py-2" onClick={() => openViewer(d)}>View</button>
                      )}
                      {!d.deletedAt && <button className="btn-ghost !px-2 !py-2" onClick={() => act.mutate(() => downloadLibraryDocument(d.id))}>Download</button>}
                      {!d.deletedAt && <button className="btn-ghost !px-2 !py-2" onClick={() => setSharing(d)}>Share with QR</button>}
                      {!d.deletedAt && <button className="btn-ghost !px-2 !py-2" onClick={() => setEditing(d)}>Rename</button>}
                      {/* Owner-only controls are drawn only for the Platform Owner; the API enforces the same rule regardless. */}
                      {isOwner && !d.deletedAt && <button className="btn-ghost !px-2 !py-2" onClick={() => void removeDoc(d)}>Delete</button>}
                      {isOwner && d.deletedAt && <button className="btn-ghost !px-2 !py-2" onClick={() => act.mutate(() => restoreLibraryDocument(d.id))}>Restore</button>}
                      {isOwner && d.deletedAt && <button className="btn-ghost !px-2 !py-2" onClick={() => void eraseDoc(d)}>Erase</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
        {docs.data?.meta && <Pagination page={page} pageSize={docs.data.meta.perPage} total={docs.data.meta.total} onPageChange={setPage} />}
      </div>

      {newCategory && <NamePrompt title="New category" label="Category name" confirmLabel="Add" onSubmit={(name) => act.mutate(() => createLibraryCategory(name))} onClose={() => setNewCategory(false)} />}
      <UploadModal open={uploadOpen} onClose={() => setUploadOpen(false)} onDone={refresh} />
      {sharing && <ShareQrModal open onClose={() => setSharing(null)} entityType="library_document" entityId={sharing.id} title={sharing.title} />}
      {editing && <RenameModal doc={editing} onClose={() => setEditing(null)} onDone={refresh} />}
      {detail && <DetailModal doc={detail} isOwner={isOwner} onClose={() => setDetail(null)} onDone={refresh} />}
      <FileViewerModal source={viewing} onClose={() => setViewing(null)} />
    </>
  );
}

function UploadModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const categories = useQuery({ queryKey: ['library', 'categories'], queryFn: listLibraryCategories, enabled: open });
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [tags, setTags] = useState('');
  const [pct, setPct] = useState(0);
  const [error, setError] = useState('');
  const reset = () => { setFile(null); setTitle(''); setDescription(''); setCategoryId(''); setTags(''); setPct(0); setError(''); };
  const m = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error('Choose a file to add.');
      if (!title.trim()) throw new Error('Title is required.');
      return uploadLibraryDocument(file, { title: title.trim(), description: description.trim() || undefined, categoryId: categoryId || undefined, tags: parseTags(tags) }, setPct);
    },
    onSuccess: () => { onDone(); reset(); onClose(); },
    onError: (e) => setError(apiErrorMessage(e)),
  });
  return (
    <Modal open={open} onClose={() => { reset(); onClose(); }} title="Add to the engineering library">
      <div className="space-y-4">
        {error && <p className="field-error" role="alert">{error}</p>}
        <div>
          <label className="field-label" htmlFor="lib-file">File</label>
          <input id="lib-file" type="file" accept={ACCEPT} className="field-input" onChange={(e) => { const f = e.target.files?.[0] ?? null; setFile(f); if (f && !title) setTitle(f.name.replace(/\.[^.]+$/, '')); }} />
          <p className="text-xs text-ink-500 mt-2">Documents are stored as uploaded and can never be replaced by team members.</p>
        </div>
        <div><label className="field-label" htmlFor="lib-title">Title *</label><input id="lib-title" className="field-input" value={title} onChange={(e) => setTitle(e.target.value)} /></div>
        <div><label className="field-label" htmlFor="lib-desc">Description</label><textarea id="lib-desc" className="field-input" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} /></div>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="field-label" htmlFor="lib-cat">Category</label>
            <Listbox id="lib-cat" className="field-input" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">Uncategorised</option>
              {(categories.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Listbox>
          </div>
          <div><label className="field-label" htmlFor="lib-tags">Tags</label><input id="lib-tags" className="field-input" placeholder="eurocode, concrete" value={tags} onChange={(e) => setTags(e.target.value)} /></div>
        </div>
        {m.isPending && <div className="h-2 rounded bg-base-700 overflow-hidden" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><div className="h-full bg-signal" style={{ width: `${pct}%` }} /></div>}
        <div className="flex justify-end gap-2">
          <button className="btn-ghost" onClick={() => { reset(); onClose(); }}>Cancel</button>
          <button className="btn-primary" disabled={m.isPending} onClick={() => m.mutate()}>{m.isPending ? `Uploading ${pct}%` : 'Add'}</button>
        </div>
      </div>
    </Modal>
  );
}

// Rename and metadata only: the form has no file input, and the API's PATCH rejects any content or key field.
function RenameModal({ doc, onClose, onDone }: { doc: LibraryDocument; onClose: () => void; onDone: () => void }) {
  const categories = useQuery({ queryKey: ['library', 'categories'], queryFn: listLibraryCategories });
  const [title, setTitle] = useState(doc.title);
  const [description, setDescription] = useState(doc.description ?? '');
  const [categoryId, setCategoryId] = useState(doc.categoryId ?? '');
  const [tags, setTags] = useState(doc.tags.join(', '));
  const [error, setError] = useState('');
  const m = useMutation({
    mutationFn: () => updateLibraryDocument(doc.id, { title: title.trim(), description, categoryId: categoryId || undefined, tags: parseTags(tags) }),
    onSuccess: () => { onDone(); onClose(); },
    onError: (e) => setError(apiErrorMessage(e)),
  });
  return (
    <Modal open onClose={onClose} title="Rename or edit details">
      <div className="space-y-4">
        {error && <p className="field-error" role="alert">{error}</p>}
        <p className="text-xs text-ink-500">Original file: {doc.originalFilename} (unchanged)</p>
        <div><label className="field-label" htmlFor="ren-title">Title</label><input id="ren-title" className="field-input" value={title} onChange={(e) => setTitle(e.target.value)} /></div>
        <div><label className="field-label" htmlFor="ren-desc">Description</label><textarea id="ren-desc" className="field-input" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} /></div>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="field-label" htmlFor="ren-cat">Category</label>
            <Listbox id="ren-cat" className="field-input" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">Uncategorised</option>
              {(categories.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Listbox>
          </div>
          <div><label className="field-label" htmlFor="ren-tags">Tags</label><input id="ren-tags" className="field-input" value={tags} onChange={(e) => setTags(e.target.value)} /></div>
        </div>
        <div className="flex justify-end gap-2"><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={m.isPending || !title.trim()} onClick={() => m.mutate()}>Save</button></div>
      </div>
    </Modal>
  );
}

function DetailModal({ doc, isOwner, onClose, onDone }: { doc: LibraryDocument; isOwner: boolean; onClose: () => void; onDone: () => void }) {
  const detail = useQuery({ queryKey: ['library', 'detail', doc.id], queryFn: () => getLibraryDocument(doc.id) });
  const history = useQuery({ queryKey: ['library', 'history', doc.id], queryFn: () => getLibraryHistory(doc.id) });
  const [pct, setPct] = useState(0);
  const [error, setError] = useState('');
  const qc = useQueryClient();
  const addVersion = useMutation({
    mutationFn: (f: File) => uploadLibraryVersion(doc.id, f, setPct),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['library'] }); onDone(); },
    onError: (e) => setError(apiErrorMessage(e)),
  });
  return (
    <Modal open onClose={onClose} title={doc.title} wide>
      <div className="space-y-4 text-sm">
        {error && <p className="field-error" role="alert">{error}</p>}
        {doc.description && <p className="text-ink-300">{doc.description}</p>}
        <div>
          <h3 className="text-xs font-medium text-ink-500 mb-2">Versions</h3>
          {(detail.data?.versions ?? []).map((v) => (
            <div key={v.versionNo} className="flex items-center justify-between py-2 border-b border-base-700/60 last:border-0">
              <span>v{v.versionNo} · {v.originalFilename} · {formatBytes(v.sizeBytes)} · {fmtDate(v.createdAt)}</span>
              <button className="btn-ghost !px-2 !py-2" onClick={() => void downloadLibraryDocument(doc.id, v.versionNo)}>Download</button>
            </div>
          ))}
          {isOwner && (
            <div className="mt-2">
              <label className="field-label" htmlFor="new-version">Add a new version (the earlier files are kept)</label>
              <input id="new-version" type="file" accept={ACCEPT} className="field-input" disabled={addVersion.isPending} onChange={(e) => { const f = e.target.files?.[0]; if (f) addVersion.mutate(f); }} />
              {addVersion.isPending && <p className="text-xs text-ink-500 mt-2">Uploading {pct}%</p>}
            </div>
          )}
        </div>
        <div>
          <h3 className="text-xs font-medium text-ink-500 mb-2">Activity</h3>
          {(history.data ?? []).length === 0 && <p className="text-ink-500">No activity recorded.</p>}
          {(history.data ?? []).map((h, i) => (
            <div key={i} className="flex justify-between py-2 border-b border-base-700/60 last:border-0 text-xs">
              <span>{h.action.replace('library.', '').replace(/_/g, ' ')} · {h.userName ?? 'unknown'}</span>
              <span className="text-ink-500">{new Date(h.occurredAt).toLocaleString()}</span>
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}
