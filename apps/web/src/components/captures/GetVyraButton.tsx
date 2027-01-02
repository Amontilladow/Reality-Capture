import { isOutsideParty } from '@engineeringos/types';
import { useAuthStore } from '../../store/auth.store';
import { useState, type ReactNode } from 'react';
import { Modal } from '../ui/Modal';
import { AppTile } from '../ui/AppTile';
import { AppWordmark } from '../ui/AppWordmark';
import { VYRA_APP } from '../../lib/vyra-app';
import { isAndroidDevice } from '../../lib/pwa-install';

/** "Get VYRA": the download of M4OS's own 360° capture app for Android, served by m4os.com. */
export function GetVyraButton({ className = '', trigger }: { className?: string; trigger?: (open: () => void) => ReactNode }) {
  // VYRA is the main contractor's own tool: not offered to outside parties.
  const outside = useAuthStore((s) => isOutsideParty(s.user?.companyRole));
  const [open, setOpen] = useState(false);
  const android = isAndroidDevice();
  if (outside) return null;
  return (
    <>
      {trigger ? trigger(() => setOpen(true)) : (
        <AppTile icon="/vyra-icon.png?v=2" name="VYRA" className={className} onClick={() => setOpen(true)} aria-label="Get VYRA 360° app" />
      )}
      <Modal open={open} onClose={() => setOpen(false)} title="VYRA by M4OS" brand={<><AppWordmark name="VYRA" height={16} /> <span className="text-xs">by <AppWordmark name="M4OS" /></span></>} eyebrow="360° reality capture">
        <div className="space-y-4 text-sm text-ink-300 leading-6">
          <p>Take a 360° photo of a room with your phone and send it straight into a project.</p>
          <a href={VYRA_APP.url} download="VYRA.apk" type="application/vnd.android.package-archive" className="btn-primary w-full justify-center">
            Download for Android
          </a>
          <p className="text-xs text-ink-400 text-center">Version {VYRA_APP.version}, about {VYRA_APP.sizeMb} MB, Android 10 or newer</p>
          {android ? (
            <p>When the download ends, open it. If Android asks, tap <b>Settings</b>, turn on <b>Allow from this source</b>, then tap <b>Install</b>. If Play Protect says it does not know the app, tap <b>More details</b> › <b>Install anyway</b>.</p>
          ) : (
            <p>Open M4OS on an Android phone and download it there. VYRA does not run on iPhone or iPad: take the 360° photo with a 360° camera and upload it under Captures.</p>
          )}
        </div>
      </Modal>
    </>
  );
}
