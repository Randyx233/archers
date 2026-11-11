import { MAP_HALF } from './constants.js';

/** Axis-aligned 3D rectangular wall block (center x,y and half-extents hx,hy). */
export interface Obstacle {
  kind: 'wall';
  x: number;
  y: number;
  hx: number;
  hy: number;
  r: number; // bounding radius = hypot(hx, hy)
  color: number; // 0 = classic blue, 1 = slate grey, 2 = coral accent
}

/** Axis-aligned rectangular checkerboard grass zone for stealth hiding. */
export interface Bush {
  id: number;
  x: number;
  y: number;
  hx: number;
  hy: number;
  r: number;
}

export interface MapData {
  obstacles: Obstacle[];
  bushes: Bush[];
}

export const MAP_SEED = 20261111;

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function addWall(list: Obstacle[], x: number, y: number, hx: number, hy: number, color = 0) {
  list.push({ kind: 'wall', x, y, hx, hy, r: Math.hypot(hx, hy), color });
}

function boxesOverlap(ax: number, ay: number, ahx: number, ahy: number, bx: number, by: number, bhx: number, bhy: number, pad = 0): boolean {
  return Math.abs(ax - bx) < ahx + bhx + pad && Math.abs(ay - by) < ahy + bhy + pad;
}

/**
 * Deterministic Arrow.io style blocky arena:
 * - Cross (+) walls, L-walls, T-walls, and straight corridor blocks
 * - Rectangular checkerboard tall-grass stealth zones
 * - Center arena (radius 380) kept open for the World Boss
 */
export function generateMap(seed = MAP_SEED): MapData {
  const rnd = mulberry32(seed);
  const obstacles: Obstacle[] = [];
  const bushes: Bush[] = [];
  const T = 22; // wall half-thickness (44 units wide, crisp blocky walls like Screenshot 1)

  const canPlace = (x: number, y: number, hx: number, hy: number, pad: number) => {
    // Keep center Boss arena clear (radius 380)
    const cx = Math.max(0, Math.abs(x) - hx);
    const cy = Math.max(0, Math.abs(y) - hy);
    if (Math.hypot(cx, cy) < 385) return false;
    if (Math.abs(x) + hx > MAP_HALF - 110 || Math.abs(y) + hy > MAP_HALF - 110) return false;
    for (const o of obstacles) {
      if (boxesOverlap(x, y, hx, hy, o.x, o.y, o.hx, o.hy, pad)) return false;
    }
    for (const b of bushes) {
      if (boxesOverlap(x, y, hx, hy, b.x, b.y, b.hx, b.hy, pad * 0.6)) return false;
    }
    return true;
  };

  // 1. Place symmetric Cross (+) walls around the middle & outer rings (iconic Arrow.io blue crosses)
  const crossCoords = [
    [-640, -640], [640, -640], [-640, 640], [640, 640],
    [0, -960], [0, 960], [-960, 0], [960, 0],
    [-1380, -1380], [1380, -1380], [-1380, 1380], [1380, 1380],
  ];
  for (const [cx, cy] of crossCoords) {
    const arm = 150;
    addWall(obstacles, cx, cy, arm, T, 0);
    addWall(obstacles, cx, cy, T, arm, 0);
  }

  // 2. Place additional grid-snapped Cross (+), L-shape, T-shape, and I-shape walls
  const gridStep = 160;
  let tries = 0;
  while (obstacles.length < 106 && tries++ < 2200) {
    const gx = Math.round(((rnd() * 2 - 1) * (MAP_HALF - 260)) / gridStep) * gridStep;
    const gy = Math.round(((rnd() * 2 - 1) * (MAP_HALF - 260)) / gridStep) * gridStep;
    const shape = rnd();
    const col = rnd() < 0.72 ? 0 : rnd() < 0.5 ? 1 : 2;
    if (shape < 0.3) {
      // Cross (+)
      const arm = 120 + Math.floor(rnd() * 2) * 30;
      if (!canPlace(gx, gy, arm, arm, 90)) continue;
      addWall(obstacles, gx, gy, arm, T, col);
      addWall(obstacles, gx, gy, T, arm, col);
    } else if (shape < 0.65) {
      // L-shape
      const len = 130 + Math.floor(rnd() * 2) * 30;
      const sx = rnd() < 0.5 ? 1 : -1;
      const sy = rnd() < 0.5 ? 1 : -1;
      if (!canPlace(gx, gy, len, len, 85)) continue;
      addWall(obstacles, gx, gy + sy * (len - T), len, T, col);
      addWall(obstacles, gx + sx * (len - T), gy, T, len, col);
    } else {
      // Straight bar (horizontal or vertical)
      const horiz = rnd() < 0.5;
      const len = 130 + Math.floor(rnd() * 3) * 30;
      const hx = horiz ? len : T;
      const hy = horiz ? T : len;
      if (!canPlace(gx, gy, hx, hy, 85)) continue;
      addWall(obstacles, gx, gy, hx, hy, col);
    }
  }

  // 3. Place rectangular checkerboard grass bush zones (like Screenshot 3)
  // First 4 guaranteed tactical bushes near the center arena ring
  const coreBushes: [number, number, number, number][] = [
    [-460, 0, 96, 144],
    [460, 0, 96, 144],
    [0, -460, 144, 96],
    [0, 460, 144, 96],
  ];
  for (const [bx, by, bhx, bhy] of coreBushes) {
    if (canPlace(bx, by, bhx, bhy, 24)) {
      bushes.push({ id: bushes.length, x: bx, y: by, hx: bhx, hy: bhy, r: Math.hypot(bhx, bhy) });
    }
  }

  tries = 0;
  while (bushes.length < 52 && tries++ < 2400) {
    const gx = Math.round(((rnd() * 2 - 1) * (MAP_HALF - 220)) / 96) * 96;
    const gy = Math.round(((rnd() * 2 - 1) * (MAP_HALF - 220)) / 96) * 96;
    const cellsX = 2 + Math.floor(rnd() * 3); // 2..4 cells
    const cellsY = 2 + Math.floor(rnd() * 3);
    const hx = cellsX * 28;
    const hy = cellsY * 28;
    if (!canPlace(gx, gy, hx, hy, 36)) continue;
    bushes.push({ id: bushes.length, x: gx, y: gy, hx, hy, r: Math.hypot(hx, hy) });
  }

  return { obstacles, bushes };
}
