// Files handed to the Share page from another page in the same tab (Scan &
// Share's "Share as a link"). Held in memory only, taken once; nothing is
// stored or uploaded until the Share page starts the transfer.
let pending: File[] | null = null;

export const shareHandoff = {
  put(files: File[]): void { pending = files; },
  take(): File[] | null { const f = pending; pending = null; return f; },
};
