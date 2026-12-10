# In-app file viewer: release note

Stored files open inside M4OS instead of downloading. A "View" button (or a click on the document title) opens one shared, full-screen viewer in Documents, the Engineering Library, the Private Vault and the external document share page. "Download" stays next to it everywhere.

## Formats
1. **PDF**: the existing pdf.js viewer (page navigation, zoom).
2. **Images** (JPG, PNG, GIF, WebP, BMP, AVIF) and **video/audio** (MP4, WebM, MOV, MP3, WAV, M4A): the browser's own image and media players.
3. **Word (.docx)**: docx-preview (Apache-2.0), rendered in a sandboxed iframe that cannot run script; embedded HTML chunks are not rendered and links keep only http(s)/mailto targets.
4. **Excel (.xlsx, .xlsm) and CSV**: exceljs (already a dependency) and a small built-in CSV parser; sheet tabs; first 2,000 rows by 60 columns, with a notice when a sheet is larger. The older `xlsx` (SheetJS 0.18) package is deliberately not used to read uploaded files (known prototype-pollution flaw on crafted workbooks).
5. **DXF**: dxf-viewer (MPL-2.0, WebGL); pan and zoom, Fit, layer on/off, dark or white background.
6. **DWG**: converted to DXF in the browser by LibreDWG (`@mlightcad/libredwg-web`, GPL-3.0) in its own Web Worker, then shown as above.
7. **Text** (txt, md, json, xml, log): shown as plain text.

Not previewed (download only): legacy Office (.doc, .xls), PowerPoint, SVG and HTML (they can carry script), executables and anything else. Legacy Office and PowerPoint are the planned next phase (server-side conversion to PDF with Gotenberg), only if users need them.

## What runs where
Everything runs in the user's browser. No new Render service, no API change, no migration, no new environment variable. Files are fetched with the same short-lived signed URLs the download buttons already use; the bytes go to a parser/renderer and are never navigated to or executed on our origin. The heavy pieces load only when a file of that kind is opened (Word about 175 kB, the DWG converter about 8 MB of WebAssembly, fetched once and then cached).

## Dependencies added (apps/web)
| Package | Version | Licence | Why |
| --- | --- | --- | --- |
| dxf-viewer | 1.0.51 | MPL-2.0 | DXF rendering. Brings its own three.js 0.186; the BIM viewer stays on 0.182, untouched |
| @mlightcad/libredwg-web | 0.9.10 | GPL-3.0 | DWG to DXF conversion |
| docx-preview | 0.4.1 | Apache-2.0 | Word rendering |
| @fontsource/noto-sans, @fontsource/noto-sans-arabic | 5.2.10, 5.2.8 | OFL-1.1 | Self-hosted fonts for drawing text (no third-party request) |

All versions pass the repository's minimum-release-age policy; no exclusion was added.

## Owner decision before release: GPL component
LibreDWG is GPL-3.0. It is shipped unmodified, runs as a separate program in its own worker and only exchanges file bytes with the app by message, and its licence text and source links are published at `/licenses/libredwg-web-GPL-3.0.txt`. This is the usual way to ship a separate GPL program alongside proprietary code, but it is a legal judgement, not an engineering one. Options if you prefer zero GPL exposure:
1. Remove DWG preview (DXF still works); DWG files then download as before.
2. Swap the converter for an MPL-licensed one built on acadrust (for example the `dwg-to-dxf` npm package). It is newer and less proven than LibreDWG.
3. Convert DWG on the server (GPL obligations do not attach to software that is not distributed), at the cost of a container change and server load.

## Known limits
1. Arabic (and other right-to-left) text inside CAD drawings renders with letters unjoined and in reverse order; this is a dxf-viewer limitation. Arabic in Word documents renders correctly.
2. Some DWG files (unusual versions or proxy objects) may fail to convert; the viewer then says so and offers the download.
3. Limits for opening in the browser: Word/Excel 40 MB, CSV 20 MB, DXF 150 MB, DWG 80 MB, images 60 MB, text 5 MB. PDF and video stream, so they have no limit. Bigger files offer the download.
4. CAD needs WebGL (all current desktop and mobile browsers).

## Deployment steps
1. Merge. The static site rebuilds; nothing else changes.
2. Smoke test on m4os.com: open a PDF, a photo, a .docx, an .xlsx, a .dxf and a .dwg from Documents or the Engineering Library with View; check Download still works; open an external document share link signed out and use View.
3. If a file fails with a CORS error in the browser console, allow GET from `https://www.m4os.com` on the R2 bucket (the BIM viewer and pdf.js already fetch from R2 this way, so no change is expected).

## Verified
1. Unit and component tests: file-type detection (including SVG/HTML/executables never previewed), CSV parsing, the viewer's download fallback, size limit, text shown as text never as markup, Escape to close. Full web suite 450/450, typecheck and lint clean, production build and SEO build verifier 188/188.
2. In Chrome (headless, software WebGL), in both `vite dev` and a production build: a real AutoCAD 2004 DWG (converted, 3 layers, text), a DXF with Latin and Arabic text, a .docx with a table and Arabic text, a two-sheet .xlsx with formulas, a semicolon CSV, a PDF and a JPEG all rendered.
3. Not yet verified: Safari and Firefox, real R2 signed URLs, large real-world DWGs from projects.
