export function tipPosition(
  point: { x: number; y: number },
  width: number,
  height: number,
  viewportWidth: number,
  viewportHeight: number,
) {
  const gap = 12;
  const margin = 10;
  const x = point.x + gap + width <= viewportWidth - margin ? point.x + gap : point.x - gap - width;
  const y =
    point.y + gap + height <= viewportHeight - margin ? point.y + gap : point.y - gap - height;
  return {
    left: Math.max(margin, Math.min(x, viewportWidth - width - margin)),
    top: Math.max(margin, Math.min(y, viewportHeight - height - margin)),
  };
}
