# In-app file viewer: release note

Stored files open inside M4OS instead of downloading. A "View" button (or a click on the document title) opens one shared, full-screen viewer in Documents, the Engineering Library, the Private Vault and the external document share page. "Download" stays next to it everywhere.

## Formats
1. **PDF**: the existing pdf.js viewer (page navigation, zoom).
2. **Images** (JPG, PNG, GIF, WebP, BMP, AVIF) and **video/audio** (MP4, WebM, MOV, MP3, WAV, M4A): the browser's own image and media players.
3. **Word (.docx)**: docx-preview (Apache-2.0), rendered in a sandboxed iframe that cannot run script; embedded HTML chunks are not rendered and links keep only http(s)/mailto targets.
4. **Excel (.xlsx, .xlsm) and CSV**: exceljs (already a dependency) and a small built-in CSV parser; sheet tabs; first 2,000 rows by 60 columns, with a notice when a sheet is larger. The older `xlsx` (SheetJS 0.18) package is deliberately not used to read uploaded files (known prototype-pollution flaw on crafted workbooks).
5. **DXF**: dxf-viewer (MPL-2.0, WebGL); pan and zoom, Fit, layer on/off, dark or white background.
6. **Text** (txt, md, json, xml, log): shown as plain text.

Not previewed (download only): **DWG** (owner decision 2026-12-10: no GPL component; the only mature open-source DWG reader, LibreDWG, is GPL-3.0), legacy Office (.doc, .xls), PowerPoint, SVG and HTML (they can carry script), executables and anything else. Legacy Office and PowerPoint are the planned next phase (server-side conversion to PDF with Gotenberg), only if users need them.

## What runs where
Everything runs in the user's browser. No new Render service, no API change, no migration, no new environment variable. Files are fetched with the same short-lived signed URLs the download buttons already use; the bytes go to a parser/renderer and are never navigated to or executed on our origin. The heavy pieces load only when a file of that kind is opened (for example Word about 175 kB).

## Dependencies added (apps/web)
| Package | Version | Licence | Why |
| --- | --- | --- | --- |
| dxf-viewer | 1.0.51 | MPL-2.0 | DXF rendering. Brings its own three.js 0.186; the BIM viewer stays on 0.182, untouched |
| docx-preview | 0.4.1 | Apache-2.0 | Word rendering |
| @fontsource/noto-sans, @fontsource/noto-sans-arabic | 5.2.10, 5.2.8 | OFL-1.1 | Self-hosted fonts for drawing text (no third-party request) |

All versions pass the repository's minimum-release-age policy; no exclusion was added.

## Owner decision: no GPL component
On 2026-12-10 the owner chose to merge without the GPL-licensed DWG converter. DWG files keep downloading as before; DXF previews. If DWG preview is wanted later without GPL, the options are an MPL-licensed converter built on acadrust (newer, less proven) or server-side conversion.

## Known limits
1. Arabic (and other right-to-left) text inside CAD drawings renders with letters unjoined and in reverse order; this is a dxf-viewer limitation. Arabic in Word documents renders correctly.
2. Limits for opening in the browser: Word/Excel 40 MB, CSV 20 MB, DXF 150 MB, images 60 MB, text 5 MB. PDF and video stream, so they have no limit. Bigger files offer the download.
3. DXF preview needs WebGL (all current desktop and mobile browsers).

## Deployment steps
1. Merge. The static site rebuilds; nothing else changes.
2. Smoke test on m4os.com: open a PDF, a photo, a .docx, an .xlsx and a .dxf from Documents or the Engineering Library with View; check Download still works; open an external document share link signed out and use View.
3. If a file fails with a CORS error in the browser console, allow GET from `https://www.m4os.com` on the R2 bucket (the BIM viewer and pdf.js already fetch from R2 this way, so no change is expected).

## Verified
1. Unit and component tests: file-type detection (including SVG/HTML/executables never previewed), CSV parsing, the viewer's download fallback, size limit, text shown as text never as markup, Escape to close. Full web suite 450/450, typecheck and lint clean, production build and SEO build verifier 188/188.
2. In Chrome (headless, software WebGL), in both `vite dev` and a production build: a DXF with Latin and Arabic text, a .docx with a table and Arabic text, a two-sheet .xlsx with formulas, a semicolon CSV, a PDF and a JPEG all rendered.
3. Not yet verified: Safari and Firefox, real R2 signed URLs and large real-world DXFs from projects.


## Update 2026-12-11: DWG preview restored without GPL
DWG files open again. They are converted to DXF in the user's browser by
`dwg-to-dxf` 0.1.2 (MPL-2.0), which is acadrust (MPL-2.0, with MIT code from
ACadSharp) compiled to WebAssembly, running in its own worker. No GPL component.
1. Package audit: the WebAssembly module imports only a clock, string
   conversion and error reporting; it has no network or DOM access. The Rust
   source (wasm/src/lib.rs) ships in the package and only calls DwgReader then
   DxfWriter.
2. Tested in Node on acadrust's own fixtures: R13, R14, 2004, 2010, 2013 and
   2018 DWGs all convert; R10 (1988) files are unsupported and one deliberately
   truncated fixture fails. Failures show a message and the Download button.
3. Browser check (Chrome): four DWGs (2004, 2013, 2018 with dynamic blocks and
   annotative objects) rendered with layers; the truncated file fell back cleanly.
4. Limit 80 MB. Notices in /licenses/.
