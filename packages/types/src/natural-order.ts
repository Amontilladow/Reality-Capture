// Order for labels people read in a list or filter (levels, zones, disciplines,
// company names): numbers inside a label count by value, so "Level 2" comes
// before "Level 10", and letter case does not split the list. Identifiers and
// file names that only need a stable order keep the plain .sort().
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

export function naturalCompare(a: string, b: string): number {
  return collator.compare(a, b);
}

export function naturalSorted(values: Iterable<string>): string[] {
  return [...values].sort(naturalCompare);
}
