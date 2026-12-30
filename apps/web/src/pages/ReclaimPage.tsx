import { PageHeader } from '../components/layout/PageHeader';

// Reclaim: a separate open-source desktop app (MIT, sudo-py-dev) for recovering deleted files.
// M4OS does not run, bundle or host it; this page only links to the author's own releases.

const RELEASES = 'https://github.com/sudo-py-dev/reclaim/releases/latest';
const SOURCE = 'https://github.com/sudo-py-dev/reclaim';

export default function ReclaimPage() {
  return (
    <div>
      <PageHeader title="Recover deleted files" subtitle="Reclaim, a free desktop app for Windows, macOS and Linux" />
      <div className="p-4 sm:p-6">
        <div className="panel max-w-2xl space-y-4 p-4 text-sm text-ink-300">
          <p>Reclaim scans a drive for deleted photos, documents and archives. It reads the scanned drive without writing to it.</p>
          <ol className="list-decimal space-y-2 pl-6">
            <li>Stop using the drive that held the files. New data can overwrite them for good.</li>
            <li>Install Reclaim on a different drive.</li>
            <li>Save what it finds to a different drive too.</li>
          </ol>
          <p>Recovery is not guaranteed: overwritten files are gone, and deleted files on an SSD are rarely recoverable.</p>
          <div className="flex flex-wrap gap-2">
            <a className="btn-primary !px-4 !py-2" href={RELEASES} target="_blank" rel="noopener noreferrer">Download from GitHub</a>
            <a className="btn-secondary !px-4 !py-2" href={SOURCE} target="_blank" rel="noopener noreferrer">Source code</a>
          </div>
          <p className="text-xs text-ink-500">Third-party software, not made or checked by M4OS. On a company PC, ask IT before installing it.</p>
        </div>
      </div>
    </div>
  );
}
