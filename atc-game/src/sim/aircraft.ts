import type { Vec2 } from './geo';
import { headingDelta, headingToVector, normalizeHeading } from './geo';

/**
 * Rough performance numbers per type. GUESS: values are ballpark figures from
 * public pilot operating handbooks, rounded; good enough to make a Cessna feel
 * different from a King Air, not a flight model.
 */
export interface Performance {
  type: string; // ICAO type designator
  cruiseKt: number;
  approachKt: number;
  minKt: number;
  maxKt: number;
  climbFpm: number;
  descentFpm: number;
  accelKtPerSec: number;
  /** Degrees per second; 3 = standard-rate turn. */
  turnRate: number;
  wake: 'L' | 'M' | 'H';
}

export const PERFORMANCE: Record<string, Performance> = {
  C172: { type: 'C172', cruiseKt: 110, approachKt: 70, minKt: 60, maxKt: 125, climbFpm: 700, descentFpm: 500, accelKtPerSec: 1, turnRate: 3, wake: 'L' },
  PA28: { type: 'PA28', cruiseKt: 120, approachKt: 75, minKt: 65, maxKt: 135, climbFpm: 650, descentFpm: 500, accelKtPerSec: 1, turnRate: 3, wake: 'L' },
  SR22: { type: 'SR22', cruiseKt: 170, approachKt: 85, minKt: 75, maxKt: 190, climbFpm: 1100, descentFpm: 800, accelKtPerSec: 1.5, turnRate: 3, wake: 'L' },
  BE20: { type: 'BE20', cruiseKt: 260, approachKt: 110, minKt: 100, maxKt: 280, climbFpm: 1800, descentFpm: 1500, accelKtPerSec: 2, turnRate: 3, wake: 'L' },
  CRJ2: { type: 'CRJ2', cruiseKt: 300, approachKt: 140, minKt: 130, maxKt: 340, climbFpm: 2500, descentFpm: 2000, accelKtPerSec: 2.5, turnRate: 3, wake: 'M' },
};

export interface AircraftInit {
  callsign: string;
  type: string;
  pos: Vec2;
  heading: number;
  altitude: number;
  speed: number;
  /** Spoken callsign for readbacks, e.g. "November Four Five Two One Kilo". */
  spoken: string;
  flightRule?: 'IFR' | 'VFR';
}

export class Aircraft {
  readonly callsign: string;
  readonly spoken: string;
  readonly perf: Performance;
  readonly flightRule: 'IFR' | 'VFR';
  pos: Vec2;
  heading: number;
  altitude: number; // feet MSL
  speed: number; // knots, ground speed (no wind yet)
  verticalSpeed = 0; // fpm, derived each step

  targetHeading: number;
  turnDirection: 'left' | 'right' | undefined;
  targetAltitude: number;
  targetSpeed: number;

  constructor(init: AircraftInit) {
    const perf = PERFORMANCE[init.type];
    if (!perf) throw new Error(`Unknown aircraft type ${init.type}`);
    this.callsign = init.callsign;
    this.spoken = init.spoken;
    this.perf = perf;
    this.flightRule = init.flightRule ?? 'VFR';
    this.pos = { ...init.pos };
    this.heading = normalizeHeading(init.heading);
    this.altitude = init.altitude;
    this.speed = init.speed;
    this.targetHeading = this.heading;
    this.turnDirection = undefined;
    this.targetAltitude = init.altitude;
    this.targetSpeed = init.speed;
  }

  get type(): string {
    return this.perf.type;
  }

  /** Advance the aircraft by `dt` seconds. */
  step(dt: number): void {
    // Heading: turn at the type's rate toward the target, honouring a forced direction.
    const delta = headingDelta(this.heading, this.targetHeading);
    if (Math.abs(delta) > 1e-6) {
      let dir = Math.sign(delta);
      if (this.turnDirection === 'left') dir = -1;
      if (this.turnDirection === 'right') dir = 1;
      const remaining = dir === Math.sign(delta) ? Math.abs(delta) : 360 - Math.abs(delta);
      const turn = Math.min(this.perf.turnRate * dt, remaining);
      this.heading = normalizeHeading(this.heading + dir * turn);
      if (turn >= remaining) {
        this.heading = normalizeHeading(this.targetHeading);
        this.turnDirection = undefined;
      }
    }

    // Speed.
    const dv = this.targetSpeed - this.speed;
    const maxDv = this.perf.accelKtPerSec * dt;
    this.speed += Math.max(-maxDv, Math.min(maxDv, dv));

    // Altitude.
    const dh = this.targetAltitude - this.altitude;
    const rate = dh > 0 ? this.perf.climbFpm : this.perf.descentFpm;
    const maxDh = (rate / 60) * dt;
    const change = Math.max(-maxDh, Math.min(maxDh, dh));
    this.altitude += change;
    this.verticalSpeed = dt > 0 ? (change / dt) * 60 : 0;

    // Position.
    const v = headingToVector(this.heading);
    const nm = (this.speed / 3600) * dt;
    this.pos = { x: this.pos.x + v.x * nm, y: this.pos.y + v.y * nm };
  }

  /** Where the aircraft will be in `seconds` if nothing changes (used for leader lines). */
  projected(seconds: number): Vec2 {
    const v = headingToVector(this.heading);
    const nm = (this.speed / 3600) * seconds;
    return { x: this.pos.x + v.x * nm, y: this.pos.y + v.y * nm };
  }
}

