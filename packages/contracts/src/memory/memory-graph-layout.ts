export type LayoutNode = { id: string; x: number; y: number };

/** Past this many notes the graph shows the best connected ones, which keeps layout instant. */
export const GRAPH_MAX_NODES = 300;

/**
 * Places linked notes near each other and unlinked ones apart (Fruchterman-Reingold), inside a
 * width by height box. The start is a fixed circle, so the same notes always give the same picture.
 */
export function layoutGraph(
  ids: readonly string[],
  edges: readonly { from: string; to: string }[],
  width: number,
  height: number,
  iterations = 120,
): LayoutNode[] {
  const count = ids.length;
  if (count === 0) return [];
  const index = new Map(ids.map((id, position) => [id, position]));
  const x = new Float64Array(count);
  const y = new Float64Array(count);
  for (let i = 0; i < count; i += 1) {
    const angle = (2 * Math.PI * i) / count;
    x[i] = width / 2 + (Math.cos(angle) * width) / 3;
    y[i] = height / 2 + (Math.sin(angle) * height) / 3;
  }
  const links = edges.flatMap((edge) => {
    const a = index.get(edge.from);
    const b = index.get(edge.to);
    return a === undefined || b === undefined ? [] : [[a, b] as const];
  });
  // Labels sit above and centered on a dot, so the sides keep more room than the top.
  const marginX = Math.min(48, width / 8);
  const marginY = 24;
  const k = Math.sqrt((width * height) / count) * 0.6;
  let temperature = width / 8;
  const dx = new Float64Array(count);
  const dy = new Float64Array(count);
  for (let step = 0; step < iterations; step += 1) {
    dx.fill(0);
    dy.fill(0);
    for (let i = 0; i < count; i += 1) {
      for (let j = i + 1; j < count; j += 1) {
        let ex = (x[i] as number) - (x[j] as number);
        let ey = (y[i] as number) - (y[j] as number);
        let distance = Math.hypot(ex, ey);
        if (distance < 0.01) {
          ex = (i % 2 ? 1 : -1) * 0.01;
          ey = (j % 2 ? 1 : -1) * 0.01;
          distance = Math.hypot(ex, ey);
        }
        const push = (k * k) / distance;
        dx[i] = (dx[i] as number) + (ex / distance) * push;
        dy[i] = (dy[i] as number) + (ey / distance) * push;
        dx[j] = (dx[j] as number) - (ex / distance) * push;
        dy[j] = (dy[j] as number) - (ey / distance) * push;
      }
    }
    for (const [a, b] of links) {
      const ex = (x[a] as number) - (x[b] as number);
      const ey = (y[a] as number) - (y[b] as number);
      const distance = Math.max(Math.hypot(ex, ey), 0.01);
      const pull = (distance * distance) / k;
      dx[a] = (dx[a] as number) - (ex / distance) * pull;
      dy[a] = (dy[a] as number) - (ey / distance) * pull;
      dx[b] = (dx[b] as number) + (ex / distance) * pull;
      dy[b] = (dy[b] as number) + (ey / distance) * pull;
    }
    for (let i = 0; i < count; i += 1) {
      // A gentle pull to the middle keeps unlinked notes on screen.
      const gx = (dx[i] as number) + (width / 2 - (x[i] as number)) * 0.12;
      const gy = (dy[i] as number) + (height / 2 - (y[i] as number)) * 0.12;
      const length = Math.max(Math.hypot(gx, gy), 0.01);
      const move = Math.min(length, temperature);
      x[i] = Math.min(width - marginX, Math.max(marginX, (x[i] as number) + (gx / length) * move));
      y[i] = Math.min(height - marginY, Math.max(marginY, (y[i] as number) + (gy / length) * move));
    }
    temperature *= 0.97;
  }
  return ids.map((id, i) => ({ id, x: x[i] as number, y: y[i] as number }));
}
