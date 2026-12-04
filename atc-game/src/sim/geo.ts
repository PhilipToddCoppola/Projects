/**
 * World coordinates are nautical miles on a flat plane centred on the airport
 * reference point: +x is east, +y is north. Headings are degrees, 0/360 = north,
 * clockwise. At the 40 NM ranges a terminal radar covers, a flat plane is fine.
 *
 * GUESS: headings are treated as magnetic = true (no variation) and there is no
 * wind yet, so indicated airspeed = ground speed.
 */
export interface Vec2 {
  x: number;
  y: number;
}

export const FEET_PER_NM = 6076.12;

export function normalizeHeading(deg: number): number {
  const h = deg % 360;
  return h <= 0 ? h + 360 : h; // 360 rather than 0, like ATC
}

/** Signed smallest difference to go from `from` to `to`, in (-180, 180]. Positive = right turn. */
export function headingDelta(from: number, to: number): number {
  let d = (to - from) % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
}

export function headingToVector(deg: number): Vec2 {
  const r = (deg * Math.PI) / 180;
  return { x: Math.sin(r), y: Math.cos(r) };
}

export function bearingTo(from: Vec2, to: Vec2): number {
  const deg = (Math.atan2(to.x - from.x, to.y - from.y) * 180) / Math.PI;
  return normalizeHeading(deg);
}

export function distance(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
