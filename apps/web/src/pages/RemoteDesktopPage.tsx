import { useState } from 'react';
import { PageHeader } from '../components/layout/PageHeader';
import { useAuthStore } from '../store/auth.store';
import { loadHosts, MAX_HOSTS, normaliseHostUrl, saveHosts, type SavedHost } from '../lib/remote-desktop/hosts';

// Remote desktop: a launcher for TailRemote, a separate open-source remote
// desktop app (AGPL-3.0, by Lewis Orton). M4OS does not run, bundle, proxy or
// authenticate it. The page only links to the official downloads and opens the
// address of a PC the user has set up. Addresses stay in this browser.

const RELEASES = 'https://github.com/LewisOrton/tailremote/releases/latest';
const SITE = 'https://tailremote.com';
const SOURCE = 'https://github.com/LewisOrton/tailremote';

const newId = () => `h-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

export default function RemoteDesktopPage() {
  const userId = useAuthStore((s) => s.user?.id);
  const [hosts, setHosts] = useState<SavedHost[]>(() => loadHosts(userId));
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [notice, setNotice] = useState('');

  const persist = (list: SavedHost[]) => {
    setHosts(list);
    if (!saveHosts(userId, list)) setNotice('Could not save in this browser. Keep the address somewhere safe.');
  };

  const add = () => {
    const url = normaliseHostUrl(address);
    if (!url) { setNotice('Enter the address shown by TailRemote on that PC, for example pc-name.tailnet.ts.net:7443.'); return; }
    if (hosts.length >= MAX_HOSTS) { setNotice(`You can save up to ${MAX_HOSTS} PCs. Remove one first.`); return; }
    persist([{ id: newId(), name: name.trim().slice(0, 60) || 'My PC', url }, ...hosts]);
    setName(''); setAddress(''); setNotice('Saved in this browser.');
  };

  return (
    <div>
      <PageHeader title="Remote desktop" subtitle="Open your own office or site PC from a browser, using TailRemote" />
      <div className="p-4 sm:p-6 space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 panel p-4 space-y-4">
            <p className="text-sm font-medium text-ink-100">My PCs</p>
            {hosts.length === 0 ? (
              <p className="text-xs text-ink-500">No PCs saved yet. Install TailRemote on a PC, then add its address below.</p>
            ) : (
              <ul className="space-y-2">
                {hosts.map((h) => (
                  <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 rounded-lg border border-base-600/60">
                    <div className="min-w-0">
                      <p className="text-sm text-ink-100 truncate">{h.name}</p>
                      <p className="text-xs text-ink-500 truncate">{h.url}</p>
                    </div>
                    <div className="flex gap-2">
                      <a className="btn-primary !px-4 !py-2" href={h.url} target="_blank" rel="noopener noreferrer">Open</a>
                      <button type="button" className="btn-secondary !px-4 !py-2" onClick={() => persist(hosts.filter((x) => x.id !== h.id))}>Remove</button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div className="space-y-2">
                <label className="field-label" htmlFor="rd-name">Name</label>
                <input id="rd-name" className="field-input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Office workstation" />
              </div>
              <div className="space-y-2 sm:col-span-2">
                <label className="field-label" htmlFor="rd-address">Address from TailRemote</label>
                <input id="rd-address" className="field-input" value={address} maxLength={300} onChange={(e) => setAddress(e.target.value)} placeholder="pc-name.tailnet.ts.net:7443" />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className="btn-secondary !px-4 !py-2" onClick={add}>Save PC</button>
              {notice && <p className="text-xs text-ink-300" role="status">{notice}</p>}
            </div>
            <p className="text-xs text-ink-500">Addresses live in this browser only. Do not save the access token or a password here.</p>
          </div>

          <div className="panel p-4 space-y-3">
            <p className="text-sm font-medium text-ink-100">Set up</p>
            <ol className="list-decimal pl-4 text-xs text-ink-300 space-y-2">
              <li>Get approval from IT before installing it on a company PC.</li>
              <li>Install Tailscale on the PC and on the device you will connect from.</li>
              <li>Download TailRemote for macOS or Windows from the official releases page and check the SHA-256 checksum.</li>
              <li>Copy the address it shows into this page and select Open.</li>
            </ol>
            <div className="flex flex-col gap-2">
              <a className="btn-secondary !px-4 !py-2 text-center" href={RELEASES} target="_blank" rel="noopener noreferrer">Official downloads</a>
              <a className="btn-secondary !px-4 !py-2 text-center" href={SITE} target="_blank" rel="noopener noreferrer">TailRemote website</a>
              <a className="btn-secondary !px-4 !py-2 text-center" href={SOURCE} target="_blank" rel="noopener noreferrer">Source and licence</a>
            </div>
            <p className="text-xs text-ink-500">TailRemote is a separate third-party app under the AGPL-3.0 licence. M4OS does not host, relay or log your session, and cannot reset its access token.</p>
          </div>
        </div>
      </div>
    </div>
  );
}
