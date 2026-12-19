import type { GroundEdge, GroundLayout } from './airport';
import { distance } from './geo';

/**
 * Taxi route finding. A pilot told "taxi to runway 27 via Bravo, Alpha" sticks
 * to the named taxiways where they can. Short links the controller doesn't
 * usually name (the ramp, the connector stub at the end of Alpha) are allowed
 * but cost more, so the route prefers what was said. The runway itself is never
 * used for taxiing.
 */
export function findTaxiRoute(layout: GroundLayout, from: string, to: string, via: string[] = []): string[] | undefined {
  if (from === to) return [from];
  const viaSet = new Set(via.map((v) => v.toUpperCase()));
  const named = (e: GroundEdge) => {
    if (viaSet.size === 0) return true;
    if (viaSet.has(e.name)) return true;
    // "via Alpha" covers the connectors A1..A4 too.
    return /^[A-Z]\d$/.test(e.name) && viaSet.has(e.name[0]);
  };
  const adj = new Map<string, { to: string; cost: number }[]>();
  for (const e of layout.edges) {
    if (e.name === 'RWY') continue;
    const len = distance(layout.nodes[e.a].pos, layout.nodes[e.b].pos);
    const cost = len * (named(e) ? 1 : 4);
    if (!adj.has(e.a)) adj.set(e.a, []);
    if (!adj.has(e.b)) adj.set(e.b, []);
    adj.get(e.a)!.push({ to: e.b, cost });
    adj.get(e.b)!.push({ to: e.a, cost });
  }
  const dist = new Map<string, number>([[from, 0]]);
  const prev = new Map<string, string>();
  const open = new Set([from]);
  while (open.size) {
    let cur = '';
    let best = Infinity;
    for (const n of open) {
      const d = dist.get(n)!;
      if (d < best) {
        best = d;
        cur = n;
      }
    }
    open.delete(cur);
    if (cur === to) break;
    for (const { to: nb, cost } of adj.get(cur) ?? []) {
      const nd = best + cost;
      if (nd < (dist.get(nb) ?? Infinity)) {
        dist.set(nb, nd);
        prev.set(nb, cur);
        open.add(nb);
      }
    }
  }
  if (!dist.has(to)) return undefined;
  const path = [to];
  while (path[0] !== from) path.unshift(prev.get(path[0])!);
  return path;
}

/** The ground node nearest a position. */
export function nearestNode(layout: GroundLayout, pos: { x: number; y: number }, kinds?: string[]): string {
  let best = '';
  let bestD = Infinity;
  for (const n of Object.values(layout.nodes)) {
    if (kinds && !kinds.includes(n.kind)) continue;
    const d = distance(n.pos, pos);
    if (d < bestD) {
      bestD = d;
      best = n.id;
    }
  }
  return best;
}
