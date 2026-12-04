import type { Aircraft } from './aircraft';
import type { Vec2 } from './geo';

/**
 * What the controller actually sees: a terminal radar only refreshes a target
 * once per antenna rotation. An ASR-9 turns at about 12.5 rpm, so ~4.8 s.
 */
export const SWEEP_SECONDS = 4.8;
export const HISTORY_LENGTH = 6;

export interface Track {
  callsign: string;
  type: string;
  pos: Vec2;
  heading: number;
  altitude: number;
  speed: number;
  verticalSpeed: number;
  /** Older returns, newest first. */
  history: Vec2[];
}

export class RadarSensor {
  tracks = new Map<string, Track>();
  private sinceSweep = SWEEP_SECONDS; // paint immediately on start

  /** Returns true when a sweep happened this step. */
  step(dt: number, aircraft: readonly Aircraft[]): boolean {
    this.sinceSweep += dt;
    if (this.sinceSweep < SWEEP_SECONDS) return false;
    this.sinceSweep -= SWEEP_SECONDS;
    this.sweep(aircraft);
    return true;
  }

  /** 0..1 position of the sweep line in its rotation. */
  get sweepPhase(): number {
    return Math.min(1, this.sinceSweep / SWEEP_SECONDS);
  }

  private sweep(aircraft: readonly Aircraft[]): void {
    const seen = new Set<string>();
    for (const a of aircraft) {
      seen.add(a.callsign);
      const prev = this.tracks.get(a.callsign);
      const history = prev ? [prev.pos, ...prev.history].slice(0, HISTORY_LENGTH) : [];
      this.tracks.set(a.callsign, {
        callsign: a.callsign,
        type: a.type,
        pos: { ...a.pos },
        heading: a.heading,
        altitude: a.altitude,
        speed: a.speed,
        verticalSpeed: a.verticalSpeed,
        history,
      });
    }
    for (const id of this.tracks.keys()) if (!seen.has(id)) this.tracks.delete(id);
  }
}
