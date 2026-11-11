import { MAP_HALF } from './constants.js';
import type { Bush, Obstacle } from './mapgen.js';

const CELL = 240;

/** Static AABB wall lookup grid shared by server simulation and client prediction. */
export class ObstacleGrid {
  private cells = new Map<number, Obstacle[]>();
  constructor(obstacles: Obstacle[]) {
    for (const o of obstacles) {
      const hx = o.hx ?? o.r;
      const hy = o.hy ?? o.r;
      const x0 = Math.floor((o.x - hx) / CELL), x1 = Math.floor((o.x + hx) / CELL);
      const y0 = Math.floor((o.y - hy) / CELL), y1 = Math.floor((o.y + hy) / CELL);
      for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
        const k = cx * 100003 + cy;
        const arr = this.cells.get(k);
        if (arr) arr.push(o); else this.cells.set(k, [o]);
      }
    }
  }
  /** Calls fn for every obstacle possibly overlapping a circle. */
  near(x: number, y: number, r: number, fn: (o: Obstacle) => void) {
    const x0 = Math.floor((x - r) / CELL), x1 = Math.floor((x + r) / CELL);
    const y0 = Math.floor((y - r) / CELL), y1 = Math.floor((y + r) / CELL);
    for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
      const arr = this.cells.get(cx * 100003 + cy);
      if (arr) for (const o of arr) fn(o);
    }
  }
}

export interface Pos { x: number; y: number }

/** Resolve circle (pos, r) overlapping an AABB wall (o.x, o.y, o.hx, o.hy). */
function pushCircleOutOfBox(pos: Pos, r: number, o: Obstacle) {
  const hx = o.hx ?? o.r;
  const hy = o.hy ?? o.r;
  const cx = Math.max(o.x - hx, Math.min(o.x + hx, pos.x));
  const cy = Math.max(o.y - hy, Math.min(o.y + hy, pos.y));
  const dx = pos.x - cx;
  const dy = pos.y - cy;
  const d2 = dx * dx + dy * dy;
  if (d2 >= r * r) return;
  if (d2 > 0.0001) {
    const d = Math.sqrt(d2);
    pos.x = cx + (dx / d) * r;
    pos.y = cy + (dy / d) * r;
  } else {
    // Center is inside the box: push out along the shallowest axis
    const px = hx + r - Math.abs(pos.x - o.x);
    const py = hy + r - Math.abs(pos.y - o.y);
    if (px < py) pos.x = o.x + (pos.x >= o.x ? hx + r : -(hx + r));
    else pos.y = o.y + (pos.y >= o.y ? hy + r : -(hy + r));
  }
}

/** Move a circle by (dx,dy), sliding smoothly along rectangular walls and clamping to the map. */
export function moveCircle(pos: Pos, r: number, dx: number, dy: number, grid: ObstacleGrid) {
  pos.x += dx;
  pos.y += dy;
  const lim = MAP_HALF - r;
  if (pos.x < -lim) pos.x = -lim; else if (pos.x > lim) pos.x = lim;
  if (pos.y < -lim) pos.y = -lim; else if (pos.y > lim) pos.y = lim;
  grid.near(pos.x, pos.y, r + 4, (o) => pushCircleOutOfBox(pos, r, o));
}

/** Returns the first wall a circle overlaps, or null. */
export function hitObstacle(x: number, y: number, r: number, grid: ObstacleGrid): Obstacle | null {
  let hit: Obstacle | null = null;
  grid.near(x, y, r, (o) => {
    if (hit) return;
    const hx = o.hx ?? o.r;
    const hy = o.hy ?? o.r;
    const cx = Math.max(o.x - hx, Math.min(o.x + hx, x));
    const cy = Math.max(o.y - hy, Math.min(o.y + hy, y));
    if ((x - cx) ** 2 + (y - cy) ** 2 < r * r) hit = o;
  });
  return hit;
}

/** Surface normal of an AABB wall at impact point (x, y) for clean arrow wall-bouncing. */
export function wallNormal(x: number, y: number, o: Obstacle): { nx: number; ny: number } {
  const hx = o.hx ?? o.r;
  const hy = o.hy ?? o.r;
  const dx = Math.abs(x - o.x) - hx;
  const dy = Math.abs(y - o.y) - hy;
  if (dx > dy) return { nx: x >= o.x ? 1 : -1, ny: 0 };
  return { nx: 0, ny: y >= o.y ? 1 : -1 };
}

/** Check if point (x, y) is inside a rectangular bush zone. */
export function pointInBush(x: number, y: number, b: { x: number; y: number; hx: number; hy: number }): boolean {
  return Math.abs(x - b.x) <= b.hx && Math.abs(y - b.y) <= b.hy;
}

/** Return the bush ID (0..N-1) containing (x, y), or -1 if outside all bushes. */
export function getBushId(x: number, y: number, bushes: Bush[]): number {
  for (let i = 0; i < bushes.length; i++) {
    const b = bushes[i];
    if (Math.abs(x - b.x) <= b.hx && Math.abs(y - b.y) <= b.hy) return b.id ?? i;
  }
  return -1;
}

/**
 * Strict bush vision rule:
 * A target inside a bush (targetBush >= 0) is ONLY visible to a viewer inside the EXACT SAME bush (viewerBush === targetBush).
 * Any viewer outside the bush (viewerBush === -1) or in a different bush cannot see the target.
 */
export function canSeeInBush(viewerBush: number, targetBush: number): boolean {
  if (targetBush < 0) return true;
  return viewerBush === targetBush;
}

export function normAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}
