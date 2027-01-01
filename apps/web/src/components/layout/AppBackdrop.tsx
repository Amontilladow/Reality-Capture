// The signed-in app's backdrop (Direction 1): the Deep Navy canvas with a
// faint engineering grid that fades out down the page and one soft, cool
// light from the top right. Colours come from the theme tokens, so it is
// navy in the dark theme and a cool near-white in the light one, and it is
// kept low-contrast so it never competes with page content. No gradients
// sweeping across the page, no glow lines: the data is the colour.
export function AppBackdrop() {
  return (
    <div aria-hidden="true" className="fixed inset-0 -z-10 pointer-events-none overflow-hidden bg-base-950">
      <div
        className="absolute inset-0 bg-grid-fine"
        style={{
          WebkitMaskImage: 'linear-gradient(180deg, #000 0%, transparent 55%)',
          maskImage: 'linear-gradient(180deg, #000 0%, transparent 55%)',
        }}
      />
      <div
        className="app-glow absolute inset-0"
        style={{ background: 'radial-gradient(60rem 36rem at 100% -10%, rgb(var(--rc-ink-500) / 0.12), transparent 70%)' }}
      />
    </div>
  );
}
