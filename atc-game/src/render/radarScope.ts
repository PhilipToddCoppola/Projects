import type { Simulation } from '../sim/simulation';
import { intentTag } from '../sim/simulation';
import type { Aircraft } from '../sim/aircraft';
import type { Track } from '../sim/radar';
import type { Vec2 } from '../sim/geo';
import { headingToVector } from '../sim/geo';
import type { ScopeView } from './view';

/**
 * Draws a STARS-like terminal radar display. GUESS: colours and data block
 * layout are an approximation of US TRACON scopes, not an exact copy.
 */
const C = {
  bg: '#05090a',
  ring: 'rgba(90, 140, 120, 0.28)',
  ringLabel: 'rgba(120, 170, 150, 0.55)',
  classD: 'rgba(80, 140, 220, 0.45)',
  runway: '#d8e0e0',
  centerline: 'rgba(200, 210, 210, 0.45)',
  fix: 'rgba(150, 160, 170, 0.8)',
  target: '#ffffff',
  history: 'rgba(80, 160, 255, ',
  block: '#3cf06a',
  blockSelected: '#ffffff',
  conflict: '#ff4040',
  scratch: '#e8c84a',
  sweep: 'rgba(60, 240, 106, 0.10)',
};

export interface ScopeUiState {
  selected?: string;
  /** Real time in ms, used for time-sharing data block fields. */
  nowMs: number;
}

export function drawScope(ctx: CanvasRenderingContext2D, sim: Simulation, view: ScopeView, ui: ScopeUiState): void {
  const { width, height } = view;
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, width, height);

  drawRangeRings(ctx, view);
  drawAirspace(ctx, sim, view);
  drawRunways(ctx, sim, view);
  drawFixes(ctx, sim, view);
  drawSweep(ctx, sim, view);

  const conflicted = new Set<string>();
  for (const c of sim.conflicts) {
    conflicted.add(c.a);
    conflicted.add(c.b);
  }
  for (const t of sim.radar.tracks.values()) {
    const a = sim.find(t.callsign);
    drawTrack(ctx, t, view, ui, conflicted.has(t.callsign), a ? scratchpad(a) : '');
  }
}

function drawRangeRings(ctx: CanvasRenderingContext2D, view: ScopeView): void {
  const origin = view.toScreen({ x: 0, y: 0 });
  const s = view.pxPerNm;
  const step = view.rangeNm > 30 ? 10 : 5;
  ctx.lineWidth = 1;
  ctx.strokeStyle = C.ring;
  ctx.fillStyle = C.ringLabel;
  ctx.font = '11px ui-monospace, Menlo, Consolas, monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  for (let r = step; r <= 60; r += step) {
    ctx.beginPath();
    ctx.arc(origin.x, origin.y, r * s, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillText(String(r), origin.x + 3, origin.y - r * s - 1);
  }
  // Compass ticks every 10 degrees on the 30 NM ring (our airspace edge).
  const R = 30 * s;
  for (let deg = 0; deg < 360; deg += 10) {
    const v = headingToVector(deg);
    const len = deg % 30 === 0 ? 10 : 5;
    ctx.beginPath();
    ctx.moveTo(origin.x + v.x * R, origin.y - v.y * R);
    ctx.lineTo(origin.x + v.x * (R - len), origin.y - v.y * (R - len));
    ctx.stroke();
  }
}

function drawAirspace(ctx: CanvasRenderingContext2D, sim: Simulation, view: ScopeView): void {
  const o = view.toScreen({ x: 0, y: 0 });
  ctx.save();
  ctx.setLineDash([6, 6]);
  ctx.strokeStyle = C.classD;
  ctx.beginPath();
  ctx.arc(o.x, o.y, sim.airport.classDRadiusNm * view.pxPerNm, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawRunways(ctx: CanvasRenderingContext2D, sim: Simulation, view: ScopeView): void {
  for (const rwy of sim.airport.runways) {
    const [a, b] = rwy.ends;
    // Extended centerlines: 10 NM, with a tick each mile and a longer one every 5.
    ctx.strokeStyle = C.centerline;
    ctx.lineWidth = 1;
    for (const end of rwy.ends) {
      const out = headingToVector(end.heading + 180); // away from the runway, toward final
      const p0 = view.toScreen(end.threshold);
      const p1 = view.toScreen({ x: end.threshold.x + out.x * 10, y: end.threshold.y + out.y * 10 });
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
      for (let nm = 1; nm <= 10; nm++) {
        const c = view.toScreen({ x: end.threshold.x + out.x * nm, y: end.threshold.y + out.y * nm });
        const len = nm % 5 === 0 ? 6 : 3;
        const perp = { x: out.y, y: out.x }; // screen-space perpendicular (y is flipped)
        ctx.beginPath();
        ctx.moveTo(c.x - perp.x * len, c.y - perp.y * len);
        ctx.lineTo(c.x + perp.x * len, c.y + perp.y * len);
        ctx.stroke();
      }
    }
    const pa = view.toScreen(a.threshold);
    const pb = view.toScreen(b.threshold);
    ctx.strokeStyle = C.runway;
    ctx.lineWidth = Math.max(3, (rwy.widthFt / 6076) * view.pxPerNm);
    ctx.beginPath();
    ctx.moveTo(pa.x, pa.y);
    ctx.lineTo(pb.x, pb.y);
    ctx.stroke();
    ctx.fillStyle = C.runway;
    ctx.font = '11px ui-monospace, Menlo, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const end of rwy.ends) {
      const back = headingToVector(end.heading + 180);
      const p = view.toScreen({ x: end.threshold.x + back.x * 0.35, y: end.threshold.y + back.y * 0.35 });
      ctx.fillText(end.id, p.x, p.y - 10);
    }
  }
}

function drawFixes(ctx: CanvasRenderingContext2D, sim: Simulation, view: ScopeView): void {
  ctx.strokeStyle = C.fix;
  ctx.fillStyle = C.fix;
  ctx.lineWidth = 1;
  ctx.font = '10px ui-monospace, Menlo, Consolas, monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (const f of sim.airport.fixes) {
    const p = view.toScreen(f.pos);
    ctx.beginPath();
    if (f.kind === 'vor') {
      for (let i = 0; i < 6; i++) {
        const ang = (Math.PI / 3) * i;
        const x = p.x + Math.cos(ang) * 6;
        const y = p.y + Math.sin(ang) * 6;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
    } else {
      ctx.moveTo(p.x, p.y - 5);
      ctx.lineTo(p.x + 4.5, p.y + 3.5);
      ctx.lineTo(p.x - 4.5, p.y + 3.5);
      ctx.closePath();
    }
    ctx.stroke();
    ctx.fillText(f.id, p.x + 8, p.y);
  }
}

function drawSweep(ctx: CanvasRenderingContext2D, sim: Simulation, view: ScopeView): void {
  const o = view.toScreen({ x: 0, y: 0 });
  const ang = sim.radar.sweepPhase * Math.PI * 2 - Math.PI / 2;
  const R = Math.hypot(view.width, view.height);
  ctx.save();
  ctx.fillStyle = C.sweep;
  ctx.beginPath();
  ctx.moveTo(o.x, o.y);
  ctx.arc(o.x, o.y, R, ang - 0.12, ang);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawTrack(
  ctx: CanvasRenderingContext2D,
  t: Track,
  view: ScopeView,
  ui: ScopeUiState,
  conflict: boolean,
  scratch: string,
): void {
  // History trail, oldest faintest.
  t.history.forEach((h, i) => {
    const p = view.toScreen(h);
    const alpha = 0.7 - i * 0.1;
    ctx.fillStyle = `${C.history}${alpha.toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 2.2, 0, Math.PI * 2);
    ctx.fill();
  });

  const p = view.toScreen(t.pos);
  const selected = ui.selected === t.callsign;
  const colour = conflict ? C.conflict : selected ? C.blockSelected : C.block;

  // One-minute projection line along the current track.
  const v = headingToVector(t.heading);
  const nm = t.speed / 60;
  const tip: Vec2 = view.toScreen({ x: t.pos.x + v.x * nm, y: t.pos.y + v.y * nm });
  ctx.strokeStyle = colour;
  ctx.globalAlpha = 0.6;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(p.x, p.y);
  ctx.lineTo(tip.x, tip.y);
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Target symbol.
  ctx.fillStyle = C.target;
  ctx.beginPath();
  ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
  ctx.fill();
  if (selected) {
    ctx.strokeStyle = C.blockSelected;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 9, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Leader line to the data block, up and to the right.
  const lx = p.x + 18;
  const ly = p.y - 18;
  ctx.strokeStyle = colour;
  ctx.beginPath();
  ctx.moveTo(p.x + 4, p.y - 4);
  ctx.lineTo(lx, ly);
  ctx.stroke();

  // Data block: callsign / altitude (hundreds) + trend + ground speed (tens), time-shared with type.
  const alt = String(Math.round(t.altitude / 100)).padStart(3, '0');
  const trend = t.verticalSpeed > 100 ? '↑' : t.verticalSpeed < -100 ? '↓' : ' ';
  const showType = Math.floor(ui.nowMs / 2000) % 2 === 1;
  const line2 = showType ? `${alt}${trend}${t.type}` : `${alt}${trend}${String(Math.round(t.speed / 10)).padStart(2, '0')}`;
  ctx.fillStyle = colour;
  ctx.font = `${selected ? 'bold ' : ''}12px ui-monospace, Menlo, Consolas, monospace`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(conflict ? `${t.callsign} CA` : t.callsign, lx + 3, ly - 2);
  ctx.fillText(line2, lx + 3, ly + 12);
  // Third line: what the flight wants (arrival, departure, overflight) and where it's going.
  if (scratch) {
    ctx.fillStyle = conflict ? C.conflict : selected ? C.blockSelected : C.scratch;
    ctx.fillText(scratch, lx + 3, ly + 26);
  }
}

/**
 * Third data block line, like a STARS scratchpad. "ARR APP27" is an arrival
 * cleared for the approach, "ARR LND27" cleared to land, "DEP CEDAR" a departure
 * heading out by Cedar, "OVR HAWKS" an overflight leaving by Hawks.
 */
export function scratchpad(a: Aircraft): string {
  const tag = intentTag(a);
  if (a.intent === 'arrival') {
    if (a.clearedToLand) return `${tag} LND${a.clearedToLand}`;
    if (a.approach) return `${tag} APP${a.approach.runway}`;
    if (a.holding) return `${tag} HOLD`;
    return `${tag} ${a.direct ?? ''}`.trim();
  }
  return `${tag} ${a.direct ?? a.exitFix ?? ''}`.trim();
}

/** Nearest track to a screen point within `maxPx`, for click selection. */
export function pickTrack(sim: Simulation, view: ScopeView, screen: Vec2, maxPx = 20): string | undefined {
  let best: string | undefined;
  let bestD = maxPx;
  for (const t of sim.radar.tracks.values()) {
    const p = view.toScreen(t.pos);
    const d = Math.hypot(p.x - screen.x, p.y - screen.y);
    if (d < bestD) {
      bestD = d;
      best = t.callsign;
    }
  }
  return best;
}
