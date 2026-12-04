import type { Vec2 } from '../sim/geo';

/** Maps world NM to canvas pixels. Owned by the UI, never by the sim. */
export class ScopeView {
  center: Vec2;
  /** NM from the centre to the nearest screen edge. */
  rangeNm: number;
  width = 0;
  height = 0;

  constructor(
    private readonly home: { center: Vec2; rangeNm: number; minNm: number; maxNm: number } = {
      center: { x: 0, y: 0 },
      rangeNm: 20,
      minNm: 3,
      maxNm: 60,
    },
  ) {
    this.center = { ...home.center };
    this.rangeNm = home.rangeNm;
  }

  get pxPerNm(): number {
    return Math.min(this.width, this.height) / 2 / this.rangeNm;
  }

  toScreen(p: Vec2): Vec2 {
    const s = this.pxPerNm;
    return { x: this.width / 2 + (p.x - this.center.x) * s, y: this.height / 2 - (p.y - this.center.y) * s };
  }

  toWorld(p: Vec2): Vec2 {
    const s = this.pxPerNm;
    return { x: this.center.x + (p.x - this.width / 2) / s, y: this.center.y - (p.y - this.height / 2) / s };
  }

  zoom(factor: number, anchor?: Vec2): void {
    const before = anchor ? this.toWorld(anchor) : undefined;
    this.rangeNm = Math.max(this.home.minNm, Math.min(this.home.maxNm, this.rangeNm * factor));
    if (anchor && before) {
      const after = this.toWorld(anchor);
      this.center = { x: this.center.x + before.x - after.x, y: this.center.y + before.y - after.y };
    }
  }

  reset(): void {
    this.center = { ...this.home.center };
    this.rangeNm = this.home.rangeNm;
  }
}
