import { AnimatePresence, m } from 'motion/react';
import { MotionScope } from '../motion/MotionScope';
import { EASE_OUT } from '../../lib/motion';
import { useToastStore } from '../../store/toast.store';
import type { ToastTone } from '../../store/toast.store';

const TONE_CLASS: Record<ToastTone, string> = {
  success: 'border-ok/30 text-ok',
  danger: 'border-danger/30 text-danger',
  info: 'border-blueprint/30 text-blueprint',
};

// Mounted once near the app root (main.tsx). Renders whatever's currently
// in useToastStore; call showToast(message, tone) from anywhere to add
// one, no provider wiring needed at the call site.
export function ToastViewport() {
  const items = useToastStore((s) => s.items);
  const dismiss = useToastStore((s) => s.dismiss);

  // Always mounted: the live region is there before the first message, and the last one can animate out.
  return (
    <MotionScope>
      <div aria-live="polite" className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2">
        <AnimatePresence initial={false}>
          {items.map((t) => (
            <m.div
              key={t.id}
              initial={{ opacity: 0, y: 16, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, x: 48, transition: { duration: 0.18, ease: 'easeIn' } }}
              transition={{ duration: 0.28, ease: EASE_OUT }}
              role="status"
              onClick={() => dismiss(t.id)}
              className={`pointer-events-auto panel border px-4 py-4 text-sm text-ink-100 shadow-lg cursor-pointer ${TONE_CLASS[t.tone]}`}
            >
              {t.message}
            </m.div>
          ))}
        </AnimatePresence>
      </div>
    </MotionScope>
  );
}
