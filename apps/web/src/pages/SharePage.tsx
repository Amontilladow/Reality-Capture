import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useDocumentTitle } from '../lib/useDocumentTitle';
import { LogoMark, Wordmark } from '../components/ui/LogoMark';
import { ThemeToggle } from '../components/ui/ThemeToggle';
import { ShareWidget } from '../components/share/ShareWidget';

// Public page: anyone can send files, and receivers usually have no M4OS
// account. Share links land here as /share#m4s=<room>.<key>; the widget reads
// the fragment and opens in receive mode. Deliberately outside
// ProtectedRoute/AppShell, like the external RFI/document pages: nothing
// else in the app is reachable from here, and the widget runs in a
// cross-origin iframe with no access to this app's state.
export default function SharePage() {
  useDocumentTitle('Send files');
  const [loadError, setLoadError] = useState<string | null>(null);

  return (
    <div className="min-h-screen bg-base-950 flex flex-col items-center px-4 py-10">
      <div className="fixed top-4 right-4 z-10">
        <ThemeToggle />
      </div>
      <div className="w-full max-w-xl">
        <Link to="/" className="flex items-center gap-2 mb-8 justify-center">
          <LogoMark className="w-9 h-9" />
          <Wordmark className="font-semibold tracking-tight text-ink-100" />
        </Link>
        <h1 className="text-xl font-semibold text-ink-100 text-center">Send files directly</h1>
        <p className="text-sm text-ink-500 text-center mt-2 mb-6">
          Files go straight from your browser to the recipient's, end-to-end encrypted. Nothing is uploaded or stored.
        </p>
        {loadError ? (
          <div className="panel tick-frame p-8 text-center text-sm text-danger" role="alert">
            {loadError}. Please try again in a moment.
          </div>
        ) : (
          <ShareWidget onLoadError={(e) => setLoadError(e.message)} />
        )}
      </div>
    </div>
  );
}
