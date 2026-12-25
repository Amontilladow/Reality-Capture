// Models imported before warnings were written for users still hold technical text; show it in plain words.
export function readableWarning(warning: string): string {
  const skipped = /^Skipped (\S+) (\S+):/.exec(warning);
  if (skipped) return `Not imported: ${skipped[1]} with GlobalId ${skipped[2]}. Check this element in the authoring tool and export again.`;
  if (warning.startsWith('Fragments generation/upload failed')) return 'The 3D view could not be built. Elements and properties were imported, but this model cannot be opened in the viewer.';
  if (warning.startsWith('Provenance capture')) return 'The source file fingerprint could not be recorded. No model content is affected.';
  return warning;
}
