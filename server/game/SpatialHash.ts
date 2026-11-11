/** Rebuilt-per-tick uniform grid for fast radius queries over moving entities. */
export class SpatialHash<T extends { x: number; y: number }> {
  private cells = new Map<number, T[]>();
  constructor(private cell: number) {}

  clear() {
    for (const arr of this.cells.values()) arr.length = 0;
  }
  private key(cx: number, cy: number) {
    return cx * 73856093 ^ cy * 19349663;
  }
  insert(e: T) {
    const k = this.key(Math.floor(e.x / this.cell), Math.floor(e.y / this.cell));
    const arr = this.cells.get(k);
    if (arr) arr.push(e); else this.cells.set(k, [e]);
  }
  /** Visit entities in cells overlapping the circle. Caller does the exact distance test. */
  query(x: number, y: number, r: number, fn: (e: T) => void) {
    const c = this.cell;
    const x0 = Math.floor((x - r) / c), x1 = Math.floor((x + r) / c);
    const y0 = Math.floor((y - r) / c), y1 = Math.floor((y + r) / c);
    for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
      const arr = this.cells.get(this.key(cx, cy));
      if (arr) for (let i = 0; i < arr.length; i++) fn(arr[i]);
    }
  }
  nearest(x: number, y: number, r: number, filter: (e: T) => boolean): T | null {
    let best: T | null = null;
    let bd = r * r;
    this.query(x, y, r, (e) => {
      const d = (e.x - x) ** 2 + (e.y - y) ** 2;
      if (d < bd && filter(e)) { bd = d; best = e; }
    });
    return best;
  }
}
