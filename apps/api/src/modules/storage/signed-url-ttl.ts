// Lifetimes (seconds) of the signed read URLs the site-drawings module issues, in ONE place.
//
// A signed URL cannot be revoked: it stays usable until it expires, even if the drawing is superseded or the
// user's access is removed one second later. A shorter lifetime only narrows that window; it is NOT revocation.
// (Immediate revocation would need API-proxied streaming with per-request authorisation, a documented future
// enhancement that is deliberately not part of this change.)
export const SIGNED_URL_TTL_SECONDS = {
  // View or download of a CURRENT revision's original file.
  siteDrawingCurrentRevision: 300,
  // The server-generated, watermarked copy of a SUPERSEDED revision.
  siteDrawingSupersededCopy: 300,
  // The short-lived URL handed to the AI extraction service.
  siteDrawingAiExtraction: 300,
} as const;
