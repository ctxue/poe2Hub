export interface TreeNodePosition {
  id: number;
  x: number;
  y: number;
  type: string;
  allocated: boolean;
  ascendancy?: string;
  groupX?: number;
  groupY?: number;
}
// In ellipse coordinates the border is a unit circle. Include the entire
// node frame plus breathing room, even on the shorter axis of the artwork.
export function ascendancyBounds(group: TreeNodePosition[], aspect: number) {
  const xs = group.map((n) => n.x),
    ys = group.map((n) => n.y);
  const x = (Math.min(...xs) + Math.max(...xs)) / 2;
  const y = (Math.min(...ys) + Math.max(...ys)) / 2;
  const radius = Math.max(
    1200,
    ...group.map((n) => Math.hypot(n.x - x, (n.y - y) / aspect) + 200 / Math.min(1, aspect)),
  );
  return { x, y, width: radius * 2, height: radius * 2 * aspect };
}

export function activeTreeNodes<T extends TreeNodePosition>(
  nodes: T[],
  names: (string | null | undefined)[],
  startNodeId?: number,
  aspectFor: (name: string) => number = () => 1,
  center?: { name: string; x: number; y: number },
): T[] {
  const selected = [...new Set(names.filter((name): name is string => !!name && name !== 'None'))];
  const main = nodes.filter((n) => !n.ascendancy || n.ascendancy === 'None');
  if (!selected.length) return main;
  const anchor = main.find((n) => n.id === startNodeId);
  if (!anchor) {
    const active = nodes.filter((n) => n.ascendancy && selected.includes(n.ascendancy));
    const primary = active.filter((n) => n.ascendancy === center?.name);
    if (!center || !primary.length) return [...main, ...active];
    const bounds = ascendancyBounds(primary, aspectFor(center.name));
    const dx = center.x - bounds.x;
    const dy = center.y - bounds.y;
    return [...main, ...active.map((n) => n.ascendancy === center.name ? {
      ...n, x: n.x + dx, y: n.y + dy,
      groupX: n.groupX == null ? undefined : n.groupX + dx,
      groupY: n.groupY == null ? undefined : n.groupY + dy,
    } : n)];
  }
  return [
    ...main,
    ...selected.flatMap((name, index) => {
      const group = nodes.filter((n) => n.ascendancy === name);
      const start = group.find((n) => n.type === 'AscendClassStart') || group[0];
      if (!start) return [];
      const bounds = ascendancyBounds(group, aspectFor(name));
      const side = index % 2 ? -1 : 1;
      // Keep the PoE1 panels alongside the character's original starting point.
      const offset = Math.max(1800, bounds.width / 2 + 140 - side * (bounds.x - start.x));
      const dx = anchor.x + side * offset - start.x;
      const dy = anchor.y - 1200 - start.y;
      return group.map((n) => ({
        ...n,
        x: n.x + dx,
        y: n.y + dy,
        groupX: n.groupX == null ? undefined : n.groupX + dx,
        groupY: n.groupY == null ? undefined : n.groupY + dy,
      }));
    }),
  ];
}
