import type { Aircraft } from '../sim/aircraft';
import { findRunwayEnd } from '../sim/airport';
import type { Vec2 } from '../sim/geo';
import { FEET_PER_NM } from '../sim/geo';
import type { Simulation } from '../sim/simulation';
import { flightStatus } from '../sim/simulation';
import type { ScopeView } from './view';

/**
 * Close-up of the airport surface, like looking at the field from the tower
 * with an airport diagram on the desk. GUESS: colours follow FAA airport
 * diagram / surface-movement conventions loosely (yellow taxi lines, white
 * runway markings, hold-short bars), simplified for a small screen.
 */
const C = {
  grass: '#1b2a1d',
  grassDark: '#16231a',
  pavement: '#3b4143',
  runway: '#2a2e30',
  white: '#e8ecec',
  yellow: '#f2c230',
  label: '#f2c230',
  labelBg: '#111',
  dep: '#7fd4ff',
  arr: '#ffb454',
  ovr: '#c8c8c8',
  selected: '#ffffff',
  alert: '#ff4040',
  text: '#e6f0ea',
};

const MONO = 'ui-monospace, Menlo, Consolas, monospace';

export interface GroundUiState {
  selected?: string;
  nowMs: number;
}

export function drawGround(ctx: CanvasRenderingContext2D, sim: Simulation, view: ScopeView, ui: GroundUiState): void {
  const { width, height } = view;
  ctx.fillStyle = C.grass;
  ctx.fillRect(0, 0, width, height);
  const ftPx = view.pxPerNm / FEET_PER_NM; // pixels per foot

  drawRamp(ctx, view, ftPx);
  drawTaxiways(ctx, sim, view, ftPx);
  drawRunway(ctx, sim, view, ftPx);
  drawHoldLines(ctx, sim, view, ftPx);
  drawLabels(ctx, sim, view);

  for (const a of sim.aircraft) drawAircraft(ctx, sim, a, view, ftPx, ui);
  drawInboundList(ctx, sim, view);
  drawRunwayAlert(ctx, sim, view, ui);
}

const P = (view: ScopeView, xFt: number, yFt: number) => view.toScreen({ x: xFt / FEET_PER_NM, y: yFt / FEET_PER_NM });

function drawRamp(ctx: CanvasRenderingContext2D, view: ScopeView, ftPx: number): void {
  const a = P(view, -620, 1200);
  ctx.fillStyle = C.pavement;
  ctx.fillRect(a.x, a.y, 1240 * ftPx, 300 * ftPx);
  // Parking T marks are drawn with the stands in drawLabels.
  // A little tower and hangar for a sense of place.
  const t = P(view, 760, 1150);
  ctx.fillStyle = '#596064';
  ctx.fillRect(t.x, t.y, 60 * ftPx, 60 * ftPx);
  ctx.fillStyle = '#9fb3bd';
  ctx.font = `10px ${MONO}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('TWR', t.x, t.y + 62 * ftPx + 2);
  const h = P(view, -900, 1220);
  ctx.fillStyle = '#4a4f52';
  ctx.fillRect(h.x, h.y, 220 * ftPx, 160 * ftPx);
  ctx.fillStyle = '#9fb3bd';
  ctx.fillText('HANGAR', h.x + 4, h.y + 4);
}

function drawTaxiways(ctx: CanvasRenderingContext2D, sim: Simulation, view: ScopeView, ftPx: number): void {
  const g = sim.airport.ground;
  ctx.lineCap = 'round';
  // Pavement first, then centrelines on top.
  for (const pass of ['pave', 'line'] as const) {
    for (const e of g.edges) {
      if (e.name === 'RWY') continue;
      const a = view.toScreen(g.nodes[e.a].pos);
      const b = view.toScreen(g.nodes[e.b].pos);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      if (pass === 'pave') {
        ctx.strokeStyle = C.pavement;
        ctx.lineWidth = Math.max(6, (e.name === 'RAMP' ? 40 : 50) * ftPx);
      } else {
        ctx.strokeStyle = C.yellow;
        ctx.lineWidth = 1.5;
      }
      ctx.stroke();
    }
  }
  ctx.lineCap = 'butt';
}

function drawRunway(ctx: CanvasRenderingContext2D, sim: Simulation, view: ScopeView, ftPx: number): void {
  for (const rwy of sim.airport.runways) {
    const [e1, e2] = rwy.ends;
    const a = view.toScreen(e1.threshold);
    const b = view.toScreen(e2.threshold);
    const w = rwy.widthFt * ftPx;
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    ctx.save();
    ctx.translate(a.x, a.y);
    ctx.rotate(ang);
    ctx.fillStyle = C.runway;
    ctx.fillRect(-150 * ftPx, -w / 2, len + 300 * ftPx, w); // short overruns
    ctx.strokeStyle = C.white;
    ctx.lineWidth = 1;
    ctx.strokeRect(0, -w / 2, len, w);
    // Centreline: 120 ft stripes with 80 ft gaps.
    ctx.fillStyle = C.white;
    for (let s = 400 * ftPx; s < len - 400 * ftPx; s += 200 * ftPx) {
      ctx.fillRect(s, -Math.max(0.75, 1.5 * ftPx), 120 * ftPx, Math.max(1.5, 3 * ftPx));
    }
    // Threshold bars ("piano keys").
    for (const [x0, dir] of [[0, 1], [len, -1]] as const) {
      for (let k = -3; k <= 3; k++) {
        if (k === 0) continue;
        const y = (k * w) / 8;
        ctx.fillRect(x0 + dir * 20 * ftPx - (dir < 0 ? 150 * ftPx : 0), y - 2 * ftPx - 1, 150 * ftPx, Math.max(2, 5 * ftPx));
      }
    }
    // Runway numbers, written to be read by a pilot landing on that end.
    ctx.font = `bold ${Math.max(11, Math.min(26, 60 * ftPx))}px ${MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const [x0, end, rot] of [[230 * ftPx, e1, Math.PI / 2], [len - 230 * ftPx, e2, -Math.PI / 2]] as const) {
      ctx.save();
      ctx.translate(x0, 0);
      ctx.rotate(rot);
      ctx.fillText(end.id, 0, 0);
      ctx.restore();
    }
    ctx.restore();
  }
}

function drawHoldLines(ctx: CanvasRenderingContext2D, sim: Simulation, view: ScopeView, ftPx: number): void {
  const g = sim.airport.ground;
  for (const n of Object.values(g.nodes)) {
    if (n.kind !== 'hold') continue;
    const p = view.toScreen(n.pos);
    const half = Math.max(10, 32 * ftPx);
    const gap = Math.max(2.5, 4 * ftPx);
    ctx.strokeStyle = C.yellow;
    ctx.lineWidth = 1.5;
    // Two solid lines on the taxiway side, two dashed lines on the runway side.
    ctx.setLineDash([]);
    for (const off of [-gap * 1.5, -gap * 0.5]) line(ctx, p.x - half, p.y + off, p.x + half, p.y + off);
    ctx.setLineDash([3, 2]);
    for (const off of [gap * 0.5, gap * 1.5]) line(ctx, p.x - half, p.y + off, p.x + half, p.y + off);
    ctx.setLineDash([]);
  }
}

function line(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number): void {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function tag(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, fg = C.label): void {
  ctx.font = `bold 11px ${MONO}`;
  const w = ctx.measureText(text).width + 6;
  ctx.fillStyle = C.labelBg;
  ctx.fillRect(x - w / 2, y - 8, w, 15);
  ctx.strokeStyle = fg;
  ctx.lineWidth = 1;
  ctx.strokeRect(x - w / 2, y - 8, w, 15);
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
}

function drawLabels(ctx: CanvasRenderingContext2D, sim: Simulation, view: ScopeView): void {
  const g = sim.airport.ground;
  // Connector names next to each one, between the hold line and Alpha.
  for (const e of g.exits) {
    const h = g.nodes[e.holdNode].pos;
    const a = g.nodes[e.clearNode].pos;
    const p = view.toScreen({ x: (h.x + a.x) / 2, y: (h.y + a.y) / 2 });
    tag(ctx, e.clearNode, p.x + 22, p.y);
  }
  for (const [x, y, t] of [[-1700, 450, 'A'], [1700, 450, 'A'], [0, 620, 'B']] as const) {
    const p = P(view, x, y);
    tag(ctx, t, p.x + (t === 'B' ? 14 : 0), p.y);
  }
  // Parking spots.
  ctx.fillStyle = C.yellow;
  ctx.font = `10px ${MONO}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  for (const s of g.stands) {
    const p = view.toScreen(g.nodes[s].pos);
    ctx.fillText(s, p.x, p.y - 16);
  }
  const ramp = P(view, -600, 920);
  ctx.fillStyle = '#9fb3bd';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  ctx.fillText('RAMP', ramp.x + 4, ramp.y - 3);
}

const WINGSPAN_FT: Record<string, number> = { C172: 36, PA28: 35, SR22: 38, BE20: 55, CRJ2: 70 };

function drawAircraft(ctx: CanvasRenderingContext2D, sim: Simulation, a: Aircraft, view: ScopeView, ftPx: number, ui: GroundUiState): void {
  const p = view.toScreen(a.pos);
  if (p.x < -60 || p.y < -60 || p.x > view.width + 60 || p.y > view.height + 60) return;
  const colour = a.intent === 'departure' ? C.dep : a.intent === 'arrival' ? C.arr : C.ovr;
  const alert = sim.runwayAlert.includes(a.callsign);
  const selected = ui.selected === a.callsign;
  const airborne = !a.onGround;
  // Drawn about twice real size so they're easy to see and click.
  const span = Math.max(24, (WINGSPAN_FT[a.type] ?? 40) * ftPx * 2.2 * (airborne ? 1.2 : 1));

  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate((a.heading * Math.PI) / 180);
  ctx.globalAlpha = airborne ? 0.85 : 1;
  ctx.fillStyle = alert ? C.alert : colour;
  plane(ctx, span);
  ctx.restore();

  if (selected) {
    ctx.strokeStyle = C.selected;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(p.x, p.y, span * 0.7 + 4, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Label: callsign, then what it's doing.
  const alt = airborne ? `  ${String(Math.round(a.altitude / 100)).padStart(3, '0')}` : '';
  const l1 = `${a.callsign}${alt}`;
  const l2 = flightStatus(a);
  ctx.font = `${selected ? 'bold ' : ''}12px ${MONO}`;
  const w = Math.max(ctx.measureText(l1).width, ctx.measureText(l2).width) + 8;
  let lx = p.x + span * 0.6 + 6;
  if (lx + w > view.width) lx = p.x - span * 0.6 - 6 - w; // keep the label on screen
  const ly = p.y - span * 0.6 - 30;
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.fillRect(lx, ly, w, 30);
  ctx.strokeStyle = alert ? C.alert : colour;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(p.x + span * 0.35, p.y - span * 0.35);
  ctx.lineTo(lx, ly + 30);
  ctx.stroke();
  ctx.fillStyle = alert ? C.alert : selected ? C.selected : colour;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(l1, lx + 4, ly + 2);
  ctx.font = `10px ${MONO}`;
  ctx.fillText(l2, lx + 4, ly + 17);
}

/** A simple top-down aeroplane, nose up (rotated by the caller). */
function plane(ctx: CanvasRenderingContext2D, span: number): void {
  const s = span / 2;
  ctx.beginPath();
  ctx.moveTo(0, -s * 0.95); // nose
  ctx.lineTo(s * 0.12, -s * 0.55);
  ctx.lineTo(s * 0.12, -s * 0.2);
  ctx.lineTo(s, 0); // right wing
  ctx.lineTo(s, s * 0.15);
  ctx.lineTo(s * 0.12, s * 0.05);
  ctx.lineTo(s * 0.08, s * 0.65);
  ctx.lineTo(s * 0.38, s * 0.85); // tail
  ctx.lineTo(s * 0.38, s * 0.97);
  ctx.lineTo(0, s * 0.9);
  ctx.lineTo(-s * 0.38, s * 0.97);
  ctx.lineTo(-s * 0.38, s * 0.85);
  ctx.lineTo(-s * 0.08, s * 0.65);
  ctx.lineTo(-s * 0.12, s * 0.05);
  ctx.lineTo(-s, s * 0.15);
  ctx.lineTo(-s, 0);
  ctx.lineTo(-s * 0.12, -s * 0.2);
  ctx.lineTo(-s * 0.12, -s * 0.55);
  ctx.closePath();
  ctx.fill();
}

/** Arrivals that aren't in the picture yet, so the tower knows who is coming. */
function drawInboundList(ctx: CanvasRenderingContext2D, sim: Simulation, view: ScopeView): void {
  const rows: string[] = [];
  for (const a of sim.aircraft) {
    if (a.onGround || !a.approach) continue;
    const end = findRunwayEnd(sim.airport, a.approach.runway);
    if (!end) continue;
    const d = Math.hypot(a.pos.x - end.threshold.x, a.pos.y - end.threshold.y);
    rows.push(`${a.callsign.padEnd(7)} ${d.toFixed(1).padStart(4)} NM  RWY ${a.approach.runway} ${a.clearedToLand ? 'CLRD LAND' : 'NO LDG CLNC'}`);
  }
  if (!rows.length) return;
  ctx.font = `12px ${MONO}`;
  const w = Math.max(...rows.map((r) => ctx.measureText(r).width)) + 16;
  const x = view.width - w - 12;
  const y = 50;
  ctx.fillStyle = 'rgba(0,0,0,0.65)';
  ctx.fillRect(x, y, w, 22 + rows.length * 16);
  ctx.fillStyle = '#9fb3bd';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('INBOUND', x + 8, y + 5);
  rows.forEach((r, i) => {
    ctx.fillStyle = r.includes('NO LDG') ? '#ffcc33' : C.arr;
    ctx.fillText(r, x + 8, y + 21 + i * 16);
  });
}

function drawRunwayAlert(ctx: CanvasRenderingContext2D, sim: Simulation, view: ScopeView, ui: GroundUiState): void {
  if (!sim.runwayAlert.length || Math.floor(ui.nowMs / 500) % 2) return;
  const text = `RUNWAY OCCUPIED  ${sim.runwayAlert.join(' / ')}`;
  ctx.font = `bold 16px ${MONO}`;
  const w = ctx.measureText(text).width + 24;
  const x = (view.width - w) / 2;
  ctx.fillStyle = C.alert;
  ctx.fillRect(x, view.height - 70, w, 28);
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, view.width / 2, view.height - 56);
}

/** Nearest aircraft to a screen point in the ground view. */
export function pickGround(sim: Simulation, view: ScopeView, screen: Vec2, maxPx = 30): string | undefined {
  let best: string | undefined;
  let bestD = maxPx;
  for (const a of sim.aircraft) {
    const p = view.toScreen(a.pos);
    const d = Math.hypot(p.x - screen.x, p.y - screen.y);
    if (d < bestD) {
      bestD = d;
      best = a.callsign;
    }
  }
  return best;
}
