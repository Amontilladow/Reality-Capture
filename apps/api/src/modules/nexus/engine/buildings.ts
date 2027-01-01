// Pure rules for projects with many buildings.

/** The share of an activity that should be done by `date`, in a straight line between its dates. */
export function plannedFraction(start: string | null, finish: string | null, date: string): number {
  if (finish && date >= finish) return 1;
  if (!start || !finish || date < start) return 0;
  return (Date.parse(date) - Date.parse(start)) / (Date.parse(finish) - Date.parse(start));
}

/** Elements of one type, ignoring the instance number authoring tools append to names. */
export const typeKey = (e: { ifcType: string | null; name: string | null }) => `${e.ifcType ?? ''}|${(e.name ?? '').replace(/:\d+$/, '').trim().toLowerCase()}`;

export const translate = (value: string, find?: string, replace?: string) => (find ? value.split(find).join(replace ?? '') : value);

/**
 * What each group of elements is linked to, kept only where every element of the group is linked the same way:
 * a group linked in part, or two ways, is counted in `mixed` and not copied.
 */
export function uniformMappings<E extends { ifcGuid: string }>(elements: E[], links: Array<{ ifcGuid: string; value: string }>, keyOf: (e: E) => string) {
  const byElement = new Map<string, string[]>();
  for (const l of links) (byElement.get(l.ifcGuid) ?? byElement.set(l.ifcGuid, []).get(l.ifcGuid)!).push(l.value);
  const groups = new Map<string, Set<string>>();
  for (const e of elements) {
    const signature = [...new Set(byElement.get(e.ifcGuid) ?? [])].sort().join('\n');
    (groups.get(keyOf(e)) ?? groups.set(keyOf(e), new Set()).get(keyOf(e))!).add(signature);
  }
  const mappings = new Map<string, string[]>();
  let mixed = 0;
  for (const [key, signatures] of groups) {
    if (signatures.size > 1) mixed += 1;
    else if (![...signatures][0]) continue;
    else mappings.set(key, [...signatures][0].split('\n'));
  }
  return { mappings, mixed };
}
