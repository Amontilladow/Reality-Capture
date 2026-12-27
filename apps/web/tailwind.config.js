/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './personal/index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Every token below resolves through a CSS custom property
        // (--rc-*, defined in index.css) instead of a literal hex value;
        // that's what makes dark mode a data-theme attribute flip rather
        // than a rebuild. Component code is completely unaffected: every
        // existing bg-base-950/text-ink-100/bg-signal/etc. class still
        // compiles to the exact same utility, it just now resolves to
        // whichever value index.css's :root or :root[data-theme="dark"]
        // block currently has in scope. See index.css for the light and
        // dark values themselves and the reasoning behind each.
        //
        // Wrapped as rgb(var(--rc-x) / <alpha-value>) rather than a plain
        // var(--rc-x): Tailwind's documented pattern for a CSS-variable
        // color that still supports its own opacity-modifier syntax
        // (bg-danger/10, border-blueprint/40, ...), which the existing
        // design system already relies on throughout (.btn-danger,
        // .panel-interactive, Modal's backdrop...). This is why index.css
        // stores each --rc-* color as "R G B" channel numbers, not a hex
        // string; <alpha-value> can only substitute into that shape.
        base: {
          950: 'rgb(var(--rc-base-950) / <alpha-value>)', // page background (canvas)
          900: 'rgb(var(--rc-base-900) / <alpha-value>)', // chrome bars / secondary surface (canvas-soft)
          800: 'rgb(var(--rc-base-800) / <alpha-value>)', // panel surface (canvas-soft)
          700: 'rgb(var(--rc-base-700) / <alpha-value>)', // raised surface / hover (field)
          600: 'rgb(var(--rc-base-600) / <alpha-value>)', // borders (hairline)
          500: 'rgb(var(--rc-base-500) / <alpha-value>)', // muted borders / dividers (hairline-soft)
        },
        ink: {
          100: 'rgb(var(--rc-ink-100) / <alpha-value>)', // primary text
          300: 'rgb(var(--rc-ink-300) / <alpha-value>)', // secondary text
          500: 'rgb(var(--rc-ink-500) / <alpha-value>)', // muted / placeholder
        },
        signal: {
          // primary action fill: mirrors ink-100 exactly, light or dark
          // (an ink-black button on white in light mode, a near-white
          // button on charcoal in dark mode), same as it always has.
          DEFAULT: 'rgb(var(--rc-signal) / <alpha-value>)',
          hover: 'rgb(var(--rc-signal-hover) / <alpha-value>)',
          muted: 'rgb(var(--rc-signal-muted) / <alpha-value>)',
        },
        // Text on a signal fill (white on Cherry Red, both themes).
        'on-signal': 'rgb(var(--rc-on-signal) / <alpha-value>)',
        blueprint: {
          // the interactive/info accent (links, active states, info badges):
          // deep amber in light mode, the sun yellow in dark mode; see
          // index.css. Focus rings use --rc-focus, not this.
          DEFAULT: 'rgb(var(--rc-blueprint) / <alpha-value>)',
          hover: 'rgb(var(--rc-blueprint-hover) / <alpha-value>)',
          muted: 'rgb(var(--rc-blueprint-muted) / <alpha-value>)',
        },
        // Dashboard-canvas accents (Risk + Reports); see index.css.
        sun: 'rgb(var(--rc-sun) / <alpha-value>)',
        noir: {
          DEFAULT: 'rgb(var(--rc-noir) / <alpha-value>)',
          hover: 'rgb(var(--rc-noir-hover) / <alpha-value>)',
        },
        'on-noir': 'rgb(var(--rc-on-noir) / <alpha-value>)',
        // The brand gold itself, fixed in both themes: only for dark surfaces
        // (.force-dark hero bands, the wordmark). On panels that follow the
        // theme, use blueprint (gold in dark, bronze in light).
        gold: 'rgb(var(--rc-gold) / <alpha-value>)',
        ok: 'rgb(var(--rc-ok) / <alpha-value>)',
        warn: 'rgb(var(--rc-warn) / <alpha-value>)',
        danger: 'rgb(var(--rc-danger) / <alpha-value>)',
        high: 'rgb(var(--rc-high) / <alpha-value>)',
        teal: {
          // Data/stat/section accent. Shares blueprint's warm amber under the
          // dashboard theme (one accent platform-wide); never used for
          // status/priority semantics (those stay on ok/warn/danger).
          DEFAULT: 'rgb(var(--rc-teal) / <alpha-value>)',
          hover: 'rgb(var(--rc-teal-hover) / <alpha-value>)',
          muted: 'rgb(var(--rc-teal-muted) / <alpha-value>)',
        },
        orange: {
          // Reserved narrowly for AI-generated content: never a status
          // color, never mixed with warn's meaning.
          DEFAULT: 'rgb(var(--rc-orange) / <alpha-value>)',
          hover: 'rgb(var(--rc-orange-hover) / <alpha-value>)',
          muted: 'rgb(var(--rc-orange-muted) / <alpha-value>)',
        },
      },
      fontFamily: {
        // Two-font system (Direction 1, approved 20 Dec 2026):
        //  - display: Manrope, the brand face: the public website, sign-in
        //    pages and every heading (fonts.css, in the main bundle);
        //  - sans: Inter, the application face: UI labels, tables, forms,
        //    metadata (fonts-app.css, loaded on application routes only).
        //  - mono: Inter too, with tabular figures and a slashed zero (set in
        //    index.css), so drawing numbers and revisions stay one family.
        // Arabic: Noto Sans Arabic (fonts.css) in every stack, right after the
        // Latin face, so mixed English and Arabic text keeps one weight.
        display: ['"Manrope"', '"Noto Sans Arabic"', 'system-ui', '-apple-system', '"Segoe UI"', 'sans-serif'],
        sans: ['"Inter"', '"Manrope"', '"Noto Sans Arabic"', 'system-ui', '-apple-system', '"Segoe UI"', 'sans-serif'],
        mono: ['"Inter"', '"Manrope"', '"Noto Sans Arabic"', 'system-ui', 'sans-serif'],
      },
      // Type scale: a 16px body stepping up by about 1.25 and rounded to the
      // 4px grid (16 / 20 / 24 / 32), with line heights of 1.4-1.5x:
      //   text-xs  14/20  secondary text: metadata, table cells, hints, chips
      //   text-sm  16/24  body: copy, labels, buttons, inputs, nav rows
      //   text-base/lg 20/28  card and section titles
      //   text-xl  24/34  sub-page titles
      //   text-2xl 32/44  page titles (PageHeader), KPI numbers
      //   eyebrow/caption/axis 12/18  small uppercase labels and chart ticks
      //   text-3xl+  display sizes (landing hero, auth titles)
      // The class names kept their roles while the sizes moved up a step
      // (body was 14px), so every existing call site follows the new scale.
      fontSize: {
        xs: ['0.875rem', { lineHeight: '1.25rem' }],
        sm: ['1rem', { lineHeight: '1.5rem' }],
        base: ['1.25rem', { lineHeight: '1.75rem' }],
        lg: ['1.25rem', { lineHeight: '1.75rem' }],
        xl: ['1.5rem', { lineHeight: '2.125rem' }],
        '2xl': ['2rem', { lineHeight: '2.75rem' }],
        // Display sizes resolve through --rc-fs-* (index.css): on a phone
        // each one steps down, so a hero line never dwarfs the text around it.
        '3xl': ['var(--rc-fs-3xl)', { lineHeight: '1.2' }],
        '4xl': ['var(--rc-fs-4xl)', { lineHeight: '1.15' }],
        '5xl': ['var(--rc-fs-5xl)', { lineHeight: '1' }],
        '6xl': ['var(--rc-fs-6xl)', { lineHeight: '1' }],
        '7xl': ['var(--rc-fs-7xl)', { lineHeight: '1' }],
        eyebrow: ['0.75rem', { lineHeight: '1.125rem', letterSpacing: '0.08em' }], // small uppercase section labels
        kpi: ['2rem', { lineHeight: '2.75rem', letterSpacing: '-0.01em' }], // dashboard/report stat-tile numbers (2xl step)
        caption: ['0.75rem', { lineHeight: '1.125rem' }], // chart value labels
        // Dense register rows on a phone (Moe, 24 Dec 2026: the drawing and document lists showed too few rows).
        // A row's title at 14/18 and its number, revision and date at 12/16, as Procore, ACC and Fieldwire do on
        // phones; from md up a row uses text-sm / text-xs again.
        row: ['0.875rem', { lineHeight: '1.125rem' }],
        'row-meta': ['0.75rem', { lineHeight: '1rem' }],
        axis: ['0.75rem', { lineHeight: '1.125rem' }], // chart tick labels
      },
      // Shadows are tinted with --rc-shadow (espresso in light, a deep warm
      // brown in dark): never Tailwind's flat black.
      boxShadow: {
        sm: '0 1px 2px 0 rgb(var(--rc-shadow) / 0.06)',
        DEFAULT: '0 1px 3px 0 rgb(var(--rc-shadow) / 0.10), 0 1px 2px -1px rgb(var(--rc-shadow) / 0.10)',
        md: '0 4px 8px -2px rgb(var(--rc-shadow) / 0.10), 0 2px 4px -2px rgb(var(--rc-shadow) / 0.08)',
        lg: '0 8px 24px -4px rgb(var(--rc-shadow) / 0.14), 0 4px 8px -4px rgb(var(--rc-shadow) / 0.08)',
        xl: '0 16px 32px -8px rgb(var(--rc-shadow) / 0.18), 0 8px 16px -8px rgb(var(--rc-shadow) / 0.10)',
        '2xl': '0 24px 48px -12px rgb(var(--rc-shadow) / 0.28)',
        inner: 'inset 0 2px 4px 0 rgb(var(--rc-shadow) / 0.06)',
        none: 'none',
      },
      backgroundImage: {
        // --rc-grid-line flips from a faint dark line (light mode) to a
        // faint light line (dark mode) in index.css; a literal dark hex
        // here would be invisible against the dark-mode canvas.
        'grid-fine': `linear-gradient(var(--rc-grid-line) 1px, transparent 1px), linear-gradient(90deg, var(--rc-grid-line) 1px, transparent 1px)`,
      },
      maxWidth: {
        measure: 'var(--rc-measure)', // running text: at most ~75 characters a line
      },
      backgroundSize: {
        'grid-fine': '24px 24px',
      },
      // Resolve through index.css's --rc-radius-* so the radius scale has one
      // source, like the colors above. Tight radii (6/8/12) suit a dense
      // engineering tool; the old 16/24 made every surface read as a bubble.
      borderRadius: {
        sm: 'var(--rc-radius-sm)',
        DEFAULT: 'var(--rc-radius-md)',
        md: 'var(--rc-radius-md)',
        lg: 'var(--rc-radius-lg)',
        card: 'var(--rc-radius-card)',
      },
    },
  },
  plugins: [],
};
