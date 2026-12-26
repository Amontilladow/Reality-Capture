// The floor a camera stands on comes from the model's storeys, never from the height of the clicked
// surface: a click half way up a wall must register the same floor as a click at its foot.

export interface FloorLevel { id: string; name: string; y: number }

interface TreeNode { category?: string | null; localId?: number | null; children?: TreeNode[] }
export interface StoreyElements { localId: number; elements: { localId: number; category: string }[] }

/** Reads the fragments spatial tree, where a category node holds the id nodes of that category. */
export function storeyElements(tree: TreeNode): StoreyElements[] {
  const storeys: StoreyElements[] = [];
  const walk = (node: TreeNode, category: string, storey: StoreyElements | null) => {
    const kind = node.category ?? category;
    let inside = storey;
    if (node.localId != null) {
      if (kind === 'IFCBUILDINGSTOREY') { inside = { localId: node.localId, elements: [] }; storeys.push(inside); }
      else if (inside && kind !== 'IFCSPACE') inside.elements.push({ localId: node.localId, category: kind });
    }
    node.children?.forEach((child) => walk(child, kind, inside));
  };
  walk(tree, '', null);
  return storeys;
}

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * The storey most of the clicked elements stand on: for each, the highest floor at or just above its
 * underside (0.5 m covers slabs, finishes and upstands).
 */
export function floorForBases(floors: FloorLevel[], bases: number[]): FloorLevel | null {
  if (!floors.length || !bases.length) return null;
  const sorted = [...floors].sort((a, b) => a.y - b.y);
  const votes = new Map<FloorLevel, number>();
  for (const base of bases) {
    const floor = [...sorted].reverse().find((f) => f.y <= base + 0.5) ?? sorted[0];
    votes.set(floor, (votes.get(floor) ?? 0) + 1);
  }
  return [...votes].sort((a, b) => b[1] - a[1] || a[0].y - b[0].y)[0][0];
}
