import { useRef, useState } from 'react';
import { showToast } from '../../store/toast.store';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../../components/layout/PageHeader';
import { Modal } from '../../components/ui/Modal';
import { Listbox } from '../../components/ui/Listbox';
import { NamePrompt } from '../../components/ui/NamePrompt';
import { apiErrorMessage } from '../../lib/api/client';
import { confirmDialog } from '../../store/confirm.store';
import { Menu } from '../../components/ui/Menu';
import { RegisterList, RegisterRow, registerDate } from '../../components/ui/Register';
import {
  browseVault, createVaultFolder, deleteVaultFile, deleteVaultFolder, downloadVaultFile, getVaultAudit, getVaultFileUrl, getVaultUsage,
  listVaultFolders, updateVaultFile, updateVaultFolder, uploadVaultFile, type VaultFile, type VaultFolder,
} from '../../lib/api/vault.api';
import { formatBytes } from '../../lib/format';
import { FileViewerModal, type FileViewerSource } from '../../components/file-viewer/FileViewerModal';
import { detectFileKind } from '../../components/file-viewer/fileKind';

// Private Storage Vault: the Platform Owner's personal cloud storage. Files are stored and handed back as opaque
// downloads; nothing here (or on the server) runs them. "View" hands the bytes of supported formats to the shared
// in-browser viewer (pdf.js, docx-preview, exceljs, dxf-viewer), which renders without executing anything. The page is only reachable for the verified owner;
// every API call it makes is re-authorised server-side and answers 404 to anyone else.
export default function PrivateVaultPage() {
  const qc = useQueryClient();
  const [folderId, setFolderId] = useState<string | undefined>();
  const [viewing, setViewing] = useState<FileViewerSource | null>(null);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [moving, setMoving] = useState<VaultFile | null>(null);
  const [showAudit, setShowAudit] = useState(false);
  type Prompt = { title: string; label: string; initial?: string; confirmLabel?: string; run: (v: string) => void };
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const usage = useQuery({ queryKey: ['vault', 'usage'], queryFn: getVaultUsage });
  const browse = useQuery({ queryKey: ['vault', 'browse', folderId], queryFn: () => browseVault(folderId) });
  const audit = useQuery({ queryKey: ['vault', 'audit'], queryFn: getVaultAudit, enabled: showAudit });
  const refresh = () => qc.invalidateQueries({ queryKey: ['vault'] });
  // done: an optional message once the change has landed. The list can take
  // a few seconds to show it, so the person is told straight away (user test
  // 19 Dec 2026: no sign a folder was made or deleted).
  const act = useMutation({
    mutationFn: ({ run }: { run: () => Promise<unknown>; done?: string }) => run(),
    onSuccess: (_r, v) => { refresh(); if (v.done) showToast(v.done, 'success'); },
    onError: (e) => setError(apiErrorMessage(e)),
  });

  async function uploadAll(files: FileList | null) {
    if (!files) return;
    setError('');
    for (const f of Array.from(files)) {
      try {
        await uploadVaultFile(f, folderId, (p) => setProgress((s) => ({ ...s, [f.name]: p })));
      } catch (e) { setError(`${f.name}: ${apiErrorMessage(e)}`); }
      setProgress((s) => Object.fromEntries(Object.entries(s).filter(([k]) => k !== f.name)));
    }
    if (fileInput.current) fileInput.current.value = '';
    void refresh();
  }
  const newFolder = () => setPrompt({ title: 'New folder', label: 'Folder name', confirmLabel: 'Create', run: (name) => act.mutate({ run: () => createVaultFolder(name, folderId), done: `Folder "${name}" created` }) });
  const renameFile = (f: VaultFile) => setPrompt({ title: 'Rename file', label: 'File name', initial: f.name, run: (name) => name !== f.name && act.mutate({ run: () => updateVaultFile(f.id, { name }), done: 'File renamed' }) });
  const renameFolder = (f: VaultFolder) => setPrompt({ title: 'Rename folder', label: 'Folder name', initial: f.name, run: (name) => name !== f.name && act.mutate({ run: () => updateVaultFolder(f.id, { name }), done: 'Folder renamed' }) });
  async function removeFile(f: VaultFile) {
    if (await confirmDialog({ message: `Delete "${f.name}"? The file is permanently removed from storage.`, tone: 'danger' })) act.mutate({ run: () => deleteVaultFile(f.id), done: `"${f.name}" deleted` });
  }
  async function removeFolder(f: VaultFolder) {
    if (await confirmDialog({ message: `Delete the folder "${f.name}"? It must be empty.`, tone: 'danger' })) act.mutate({ run: () => deleteVaultFolder(f.id), done: `Folder "${f.name}" deleted` });
  }

  const u = usage.data;
  const pct = u && u.quotaBytes ? Math.min(100, Math.round((u.bytesUsed / u.quotaBytes) * 100)) : null;
  const data = browse.data;

  return (
    <>
      <PageHeader
        eyebrow="Platform owner"
        title="Private storage vault"
        subtitle="Visible to you only. Files are stored securely and never run by the platform."
        actions={
          <>
            <button className="btn-secondary" onClick={newFolder}>+ Folder</button>
            <button className="btn-primary" onClick={() => fileInput.current?.click()}>Upload files</button>
            <input ref={fileInput} type="file" multiple className="hidden" aria-label="Choose files to upload" onChange={(e) => void uploadAll(e.target.files)} />
          </>
        }
      />
      <div className="p-4 sm:p-6 space-y-4">
        {error && <p className="field-error" role="alert">{error}</p>}
        {u && (
          <div className="panel tick-frame p-4 space-y-2">
            <div className="flex flex-wrap justify-between gap-2 text-sm">
              <span>{formatBytes(u.bytesUsed)} used · {u.files} file{u.files === 1 ? '' : 's'} · {u.folders} folder{u.folders === 1 ? '' : 's'}</span>
              <span className="text-ink-500">{u.quotaBytes ? `${formatBytes(u.quotaBytes)} quota · ${formatBytes(u.quotaRemainingBytes ?? 0)} free` : 'No platform quota set (storage is billed by the provider)'}</span>
            </div>
            {pct !== null && <div className="h-2 rounded bg-base-700 overflow-hidden" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><div className="h-full bg-signal" style={{ width: `${pct}%` }} /></div>}
          </div>
        )}

        <nav aria-label="Folder path" className="flex flex-wrap items-center gap-2 text-sm">
          <button className="text-blueprint hover:text-blueprint-hover" onClick={() => setFolderId(undefined)}>Vault</button>
          {(data?.breadcrumbs ?? []).map((c) => (
            <span key={c.id} className="flex items-center gap-2"><span className="text-ink-500">/</span><button className="text-blueprint hover:text-blueprint-hover" onClick={() => setFolderId(c.id)}>{c.name}</button></span>
          ))}
        </nav>

        {Object.entries(progress).map(([name, p]) => (
          <div key={name} className="text-xs text-ink-500">Uploading {name} · {p}%<div className="h-2 mt-2 rounded bg-base-700 overflow-hidden"><div className="h-full bg-signal" style={{ width: `${p}%` }} /></div></div>
        ))}
        {browse.isLoading && <div className="text-sm text-ink-500">Loading…</div>}
        {data && data.folders.length === 0 && data.files.length === 0 && <div className="tick-frame panel p-12 text-center text-sm text-ink-500">This folder is empty. Upload files or create a folder.</div>}

        {data && (data.folders.length > 0 || data.files.length > 0) && (
          <>
          <div className="md:hidden">
            <RegisterList label="Vault">
              {data.folders.map((f) => (
                <RegisterRow
                  key={f.id}
                  code="DIR" codeLabel="Folder" tone="neutral"
                  number={`${f.fileCount} file${f.fileCount === 1 ? '' : 's'}`} title={f.name}
                  meta={{ bottom: registerDate(f.createdAt) }}
                  onOpen={() => setFolderId(f.id)}
                  trailing={<Menu label={`Actions for ${f.name}`} buttonClassName="btn-ghost !px-2" buttonContent={<span aria-hidden="true">⋯</span>} sections={[{ items: [
                    { label: 'Rename', onSelect: () => renameFolder(f) },
                    { label: 'Delete', danger: true, onSelect: () => void removeFolder(f) },
                  ] }]} />}
                />
              ))}
              {data.files.map((f) => {
                const kind = f.originalFilename.includes('.') ? f.originalFilename.split('.').pop()!.toUpperCase() : 'FILE';
                const viewable = detectFileKind({ filename: f.originalFilename, mimeType: f.mimeType }) !== 'unsupported';
                const view = () => setViewing({
                  filename: f.originalFilename,
                  mimeType: f.mimeType,
                  getUrl: async () => (await getVaultFileUrl(f.id)).url,
                  onDownload: () => act.mutate({ run: () => downloadVaultFile(f.id) }),
                });
                return (
                  <RegisterRow
                    key={f.id}
                    code={kind} codeLabel={`${kind} file`} tone="info"
                    number={f.originalFilename} title={f.name}
                    meta={{ top: formatBytes(f.sizeBytes), bottom: registerDate(f.createdAt) }}
                    onOpen={() => (viewable ? view() : act.mutate({ run: () => downloadVaultFile(f.id) }))}
                    trailing={<Menu label={`Actions for ${f.name}`} buttonClassName="btn-ghost !px-2" buttonContent={<span aria-hidden="true">⋯</span>} sections={[{ items: [
                      ...(viewable ? [{ label: 'View', onSelect: view }] : []),
                      { label: 'Download', onSelect: () => act.mutate({ run: () => downloadVaultFile(f.id) }) },
                      { label: 'Rename', onSelect: () => renameFile(f) },
                      { label: 'Move', onSelect: () => setMoving(f) },
                      { label: 'Delete', danger: true, onSelect: () => void removeFile(f) },
                    ] }]} />}
                  />
                );
              })}
            </RegisterList>
          </div>
          <div className="hidden md:block panel tick-frame overflow-x-auto" tabIndex={0}>
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-ink-500 border-b border-base-600">
                <th className="px-4 py-2 font-medium">Name</th><th className="px-4 py-2 font-medium">Size</th><th className="px-4 py-2 font-medium">Added</th><th className="px-4 py-2 font-medium" />
              </tr></thead>
              <tbody>
                {data.folders.map((f) => (
                  <tr key={f.id} className="border-b border-base-700/60 hover:bg-base-700">
                    <td className="px-4 py-2"><button className="text-blueprint hover:text-blueprint-hover" onClick={() => setFolderId(f.id)}>📁 {f.name}</button></td>
                    <td className="px-4 py-2 text-ink-500">{f.fileCount} file{f.fileCount === 1 ? '' : 's'}</td>
                    <td className="px-4 py-2 text-ink-500">{new Date(f.createdAt).toLocaleDateString()}</td>
                    <td className="px-4 py-2 text-right whitespace-nowrap">
                      <button className="btn-ghost !px-2 !py-2" onClick={() => renameFolder(f)}>Rename</button>
                      <button className="btn-ghost !px-2 !py-2" onClick={() => void removeFolder(f)}>Delete</button>
                    </td>
                  </tr>
                ))}
                {data.files.map((f) => (
                  <tr key={f.id} className="border-b border-base-700/60 last:border-0 hover:bg-base-700">
                    <td className="px-4 py-2">{f.name}{f.name !== f.originalFilename && <div className="text-xs text-ink-500">{f.originalFilename}</div>}</td>
                    <td className="px-4 py-2 text-ink-300">{formatBytes(f.sizeBytes)}</td>
                    <td className="px-4 py-2 text-ink-500">{new Date(f.createdAt).toLocaleDateString()}</td>
                    <td className="px-4 py-2 text-right whitespace-nowrap">
                      {detectFileKind({ filename: f.originalFilename, mimeType: f.mimeType }) !== 'unsupported' && (
                        <button className="btn-ghost !px-2 !py-2" onClick={() => setViewing({
                          filename: f.originalFilename,
                          mimeType: f.mimeType,
                          getUrl: async () => (await getVaultFileUrl(f.id)).url,
                          onDownload: () => act.mutate({ run: () => downloadVaultFile(f.id) }),
                        })}>View</button>
                      )}
                      <button className="btn-ghost !px-2 !py-2" onClick={() => act.mutate({ run: () => downloadVaultFile(f.id) })}>Download</button>
                      <button className="btn-ghost !px-2 !py-2" onClick={() => renameFile(f)}>Rename</button>
                      <button className="btn-ghost !px-2 !py-2" onClick={() => setMoving(f)}>Move</button>
                      <button className="btn-ghost !px-2 !py-2" onClick={() => void removeFile(f)}>Delete</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}

        <div>
          <button className="btn-ghost" onClick={() => setShowAudit((v) => !v)}>{showAudit ? 'Hide activity log' : 'Show activity log'}</button>
          {showAudit && (
            <div className="panel tick-frame mt-2 p-4 text-xs space-y-2">
              {(audit.data ?? []).map((a) => <div key={a.id} className="flex justify-between gap-4"><span>{a.action.replace('vault.', '').replace(/_/g, ' ')} · {a.resourceLabel ?? ''}</span><span className="text-ink-500">{new Date(a.occurredAt).toLocaleString()}</span></div>)}
              {audit.data?.length === 0 && <span className="text-ink-500">No activity yet.</span>}
            </div>
          )}
        </div>
      </div>
      {prompt && <NamePrompt title={prompt.title} label={prompt.label} initial={prompt.initial} confirmLabel={prompt.confirmLabel} onSubmit={prompt.run} onClose={() => setPrompt(null)} />}
      {moving && <MoveModal file={moving} onClose={() => setMoving(null)} onMove={(to) => { act.mutate({ run: () => updateVaultFile(moving.id, { folderId: to }), done: 'File moved' }); setMoving(null); }} />}
      <FileViewerModal source={viewing} onClose={() => setViewing(null)} />
    </>
  );
}

function MoveModal({ file, onClose, onMove }: { file: VaultFile; onClose: () => void; onMove: (folderId: string | null) => void }) {
  const folders = useQuery({ queryKey: ['vault', 'folders'], queryFn: listVaultFolders });
  const [target, setTarget] = useState('');
  return (
    <Modal open onClose={onClose} title={`Move "${file.name}"`}>
      <div className="space-y-4">
        <Listbox aria-label="Destination folder" className="field-input" value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="">Vault root</option>
          {(folders.data ?? []).map((f) => <option key={f.id} value={f.id}>{f.path}</option>)}
        </Listbox>
        <div className="flex justify-end gap-2"><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={() => onMove(target || null)}>Move</button></div>
      </div>
    </Modal>
  );
}
