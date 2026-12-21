// Pure: which addresses the in-app record viewer may show. Only pages of the M4OS website itself; any other
// address (a link inside a record) is handed to the phone's browser instead of loading inside the app.
export function isInternalUrl(url: string, baseUrl: string): boolean {
  try {
    const u = new URL(url); const b = new URL(baseUrl);
    return u.protocol === b.protocol && u.host === b.host;
  } catch { return false; }
}

// A record path must be a plain site path: no scheme, no host, no protocol-relative address.
export function isSafeRecordPath(path: string): boolean {
  return /^\/[A-Za-z0-9_\-./?=&%]*$/.test(path) && !path.startsWith('//') && !path.includes('..');
}
