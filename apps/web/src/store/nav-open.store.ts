import { create } from 'zustand';

const OPEN_KEY = 'rc.nav.open';

function readOpen(): Set<string> {
  try {
    const raw = localStorage.getItem(OPEN_KEY);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

// Which sidebar sections are open, shared by the main menu and the Settings
// section at the bottom, and kept in localStorage so the sidebar opens the
// way it was left.
export const useNavOpenStore = create<{ open: Set<string>; set: (id: string, isOpen: boolean) => void }>((set, get) => ({
  open: readOpen(),
  set: (id, isOpen) => {
    const next = new Set(get().open);
    if (isOpen) next.add(id);
    else next.delete(id);
    try {
      localStorage.setItem(OPEN_KEY, JSON.stringify([...next]));
    } catch {
      // Storage unavailable (private browsing): state just isn't remembered.
    }
    set({ open: next });
  },
}));
