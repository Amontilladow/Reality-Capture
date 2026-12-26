import axios from 'axios';

/**
 * Saves a Blob through the browser, the same way an <a href download> link would. revokeAfterMs keeps the object URL
 * alive for a while after the click (large files on some browsers read it lazily); 0 revokes it straight away.
 */
export function saveBlob(blob: Blob, filename: string, revokeAfterMs = 0): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  if (revokeAfterMs > 0) setTimeout(() => URL.revokeObjectURL(url), revokeAfterMs);
  else URL.revokeObjectURL(url);
}

/**
 * A user-facing message for a failed request made with responseType 'blob'. Such requests receive the API's JSON error
 * envelope as a Blob too, so its message is read out of the Blob first; a timeout gets timeoutMessage, and anything else
 * the error's own message or fallback.
 */
export async function blobErrorMessage(err: unknown, timeoutMessage: string, fallback: string): Promise<string> {
  if (axios.isAxiosError(err) && err.response?.data instanceof Blob) {
    try {
      const parsed = JSON.parse(await err.response.data.text()) as { error?: { message?: string }; message?: string };
      const message = parsed.error?.message ?? parsed.message;
      if (message) return message;
    } catch { /* not JSON */ }
  }
  if (axios.isAxiosError(err) && err.code === 'ECONNABORTED') return timeoutMessage;
  return err instanceof Error && err.message ? err.message : fallback;
}
