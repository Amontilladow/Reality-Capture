/// <reference types="vite/client" />

/** This build's id (vite.config.ts); compared with /version.json to spot a new release. */
declare const __APP_BUILD__: string;

/** A file bundled into one inline script string (vite.config.ts, inlineBundle). */
declare module '*?inline-bundle' {
  const code: string;
  export default code;
}
