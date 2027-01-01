# M4OS design system

The design contract for m4os.com: the website, the sign-in pages and the
application. The code is the source of truth. This page says where each part
lives and the rules that keep screens consistent.

Direction 1, "Futuristic Modern Bold", approved on 20 Dec 2026.

## 1. Where it lives

| Part | File |
|---|---|
| Colour tokens (light and dark) | `apps/web/src/index.css` (`--rc-*` variables) |
| Tailwind names for the tokens, fonts and type scale | `apps/web/tailwind.config.js` |
| Fonts | `apps/web/src/fonts.css` (Manrope, Noto Sans Arabic), `fonts-app.css` (Inter, application routes only) |
| Shared components | `apps/web/src/components/ui/` (Button, StatTile, Badge, Modal, Listbox, RecordRow, Tabs and others) |
| Page layout | `apps/web/src/components/layout/` (AppShell, PageHeader, PageTabs) |
| Status colours for issues and other records | `apps/web/src/lib/status-tone.ts` |

## 2. Colour

1. **Deep Navy** `#0A0F1F` is the dark page background and the light theme's primary text. Text is never pure black.
2. **M4OS Red** `#C8102E` (`signal`) fills the one primary action on a screen.
3. **M4OS Gold** `#F4B400` is the interactive accent in dark mode and the focus ring. In light mode the accent and ring use a deeper gold so they keep 3:1 contrast on white.
4. Status colours (`ok`, `warn`, `danger`, `high`) mean state only. Amber `warn` stays visibly apart from brand gold.
5. Always use a token (`bg-base-800`, `text-ink-300`, `text-signal`), never a literal hex value, so light and dark themes both work. The theme follows the device unless the user picks one; `data-theme` on `<html>` records the choice.

## 3. Type

1. **Manrope** (`font-display`) is the brand face: the website, sign-in pages and every heading, bold and tight.
2. **Inter** (`font-sans`) is the application face: labels, tables, forms and metadata. Figures are tabular with a slashed zero, so drawing numbers and revisions line up.
3. **Noto Sans Arabic** follows the Latin face in every stack, so mixed English and Arabic text keeps one weight.
4. Type scale on a 4px grid: 14/20 secondary text, 16/24 body, 20/28 card titles, 24/34 sub-page titles, 32/44 page titles and KPI numbers, 12/18 small uppercase labels.

## 4. Layout and components

1. Every page starts with `PageHeader`; project pages add `PageTabs`.
2. Numbers that matter are `StatTile`s in a `stat-grid`: 3 across on a phone, 6 on a wide screen, with no tile left alone on a row.
3. Lists use `RecordRow` on phones and a table on wider screens. Tables never squeeze into a phone width.
4. One primary (red) button per screen. Secondary actions use `btn-secondary`; destructive ones ask first through `confirmDialog`.
5. The project Overview is a summary only: a one-line greeting with the time, one status sentence with four figures, one attention list and folded sections. A record appears on it once, and creating records stays on each module's own page.
6. Labels are written out in full. Drawing numbers, titles and names are never cut off with an ellipsis where the full text fits on two lines.

## 5. Checking a screen

Before a screen ships, check it on a phone width (390px) and a desktop width,
in light and dark mode, with an Arabic name in at least one field.

## 6. NEXUS by M4OS

NEXUS has its own identity, on only while a NEXUS page is open (`<html data-brand="nexus">`):

1. Theme and tokens: `apps/web/src/pages/nexus/nexus.css` and `nexus_design_tokens.css` (Deep Navy `#071A2B`, surfaces `#0B263D`, Electric Teal `#00B8D4`, amber `#E9A51A` for datum markers and attention only).
2. Logos and page icons: `brand.tsx`, `apps/web/src/assets/nexus/`, `apps/web/public/nexus/`.
3. Type: Space Grotesk for headings, Inter for the interface, JetBrains Mono for figures.
4. Flat surfaces: 4 to 6px corners, hairline borders, no shadows, blur or glow.

## 7. Products and FORMA by M4OS

Products are part of M4OS, not separate themes. They use the tokens, type, shared classes and light and dark
modes of sections 1 to 4; a product is told apart by its approved logo and what it says.

1. No product palette, theme switch or typeface. `pages/products/forma.css` holds only what M4OS has no class for:
   field source markers, drawing strokes (from `--rc-*` tokens) and the printed sheets.
2. Apps open from icons above the project list (`AppLink` in `components/ui/AppTile.tsx`), in the VYRA tile's size
   and frame: NEXUS for everyone, FORMA for the platform owner. Neither has a menu row, and there is no Products page.
   NEXUS asks for the project first; FORMA's page does too, and fills it into every tool. The favicon switches on
   FORMA's pages.
3. FORMA's three tools share `studio/Workbench.tsx`: `PageHeader`, six stages (project, geometry or element, loads
   or pressure, components, verification, results and report) and the live result beside the input stages.
   Verification lists failures and the highest utilisation first; the full check table is one fold away.
4. Printed sheets are white paper in either theme, set in Calibri (Carlito, same widths, where absent).
5. FORMA's pages, icon and download are the platform owner's alone while FORMA is tested.

The download is served by `GET /products/forma/download` from object storage. Publish a release with
`node apps/api/scripts/publish-forma-release.mjs <package.zip> <version>`; until then the page says it is not released.

### FORMA design workspace

`/projects/products/forma/design` (platform owner only). The engine is pure TypeScript in
`apps/web/src/lib/forma/` and runs in the browser; nothing is stored on the server.

- A check is PASS only when the ratio is within 1.0 and the values behind it, and the design basis,
  are confirmed with a stated source. Otherwise it is REVIEW. The overall result is FAIL or
  REVIEW REQUIRED, never approved.
- The supplied member, plywood and Cuplock values are indicative and start unconfirmed.
- Not designed: walls, columns, side-form ties, sloped or stepped soffits, wind and overturning,
  punching, early-age slab strength and ground bearing. These show as NOT CHECKED.
- Back-propping is checked only when switched on: each floor below takes its available share of the
  pour and props carry the remainder down, using floor loads supplied by the permanent works engineer.
- PDF is produced by the browser's print dialog from the report sheets. DWG can be read, not written.

### FORMA access scaffold

`/projects/products/forma/scaffold` (platform owner only), engine in `lib/forma/scaffold.ts`. One facade
run of independent tied cuplock: boards, transom, ledger, standard, braces, ties, anchors, erection
stability and sole board. The same PASS and REVIEW rules apply per block of values.

- Loaded platforms are entered by the engineer; loading fewer than are boarded raises a site control.
- Anchor capacity is the maker's allowable load, never calculated from the bolt steel alone.
- Ledger and transom bending is checked against the plain tube, not against a published UDL table.

### FORMA walls and columns

`/projects/products/forma/walls` (platform owner only), engine in `lib/forma/wall.ts` with the beam solver in
`lib/forma/beam.ts`. Double-sided walls, single-sided walls and columns, as plywood, girders and walers or as a
supplier panel rated for a pressure. Pressure is CIRIA 108, DIN 18218:2010, ACI 347, full liquid head or a value the engineer gives: liquid
from the top of the pour down to the maximum, constant below. Single-sided work reports anchor tension, rear-foot
reaction and uplift; anchor embedment, frame members and the slab under the rear foot stay with the engineer.
Supplier ratings are entered and confirmed, never shipped as approved values.
A given pressure is shown beside the CIRIA 108 and DIN 18218 figures for the same pour. The DIN warm-concrete
reduction is off unless chosen, and the pressure is held constant to the base. For single-sided work the pull can be shared
between several anchors per frame, and a supplier's stated anchor and rear-foot forces can be entered and compared with
statics. Panel systems are tied at listed levels; walers and panel spans for that grid are left NOT CHECKED.

### FORMA documents and standard values

- Every report sheet carries a title block and a sign-off table (`studio/Sheets.tsx`). Company and preparer come from
  the signed-in account; an M4OS project fills its number and parties. Signatures and dates are left blank.
- Values from a standard (`lib/forma/standards.ts`) are locked until Edit is pressed. A change records the user's name
  and the date, resets the affected confirmation, and is listed in the report and the workbook. Violet marks a
  standard value, orange an edited one, teal the user's input, dashed amber an example figure still to replace.
- The record is kept in the design file on the user's device. It is a record for the reviewer, not a tamper-proof audit log.
- Only `STANDARD_EDIT_ROLES` (super admin, technical manager, structural and senior structural engineer) see Edit.
  The check is in the browser, where the calculation runs.
- The company logo on report sheets is uploaded by the super admin (`PUT /company/logo`, JPG or PNG up to 2 MB).
- "Missing items" in each tool lists the logo, report details and every block without a document or confirmation.
  Documents (PDF, JPG, PNG, XLSX, DOCX up to 10 MB) go to company storage through `/products/forma/files`, platform
  owner only. FORMA does not read values out of them: the engineer enters and confirms the figures.
- Each sheet keeps a box for the client, consultant and main contractor logos, uploaded per design (JPG or PNG,
  2 MB). Choosing a different project clears them.
