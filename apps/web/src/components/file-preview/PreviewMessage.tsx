import type { ReactNode } from 'react';

// Kept apart from viewers.tsx so importing it never pulls in the heavy viewer libraries.
export function PreviewMessage({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'error' }) {
  return (
    <div className={`py-16 text-center text-sm ${tone === 'error' ? 'text-red-400' : 'text-ink-500'}`} role={tone === 'error' ? 'alert' : 'status'}>
      {children}
    </div>
  );
}
