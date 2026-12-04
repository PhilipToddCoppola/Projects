import { Aircraft } from './aircraft';
import type { AircraftInit } from './aircraft';
import type { Airport } from './airport';
import { airlineCallsign, generalAviationCallsign } from './callsigns';
import { SimClock } from './clock';
import { formatReadback, parseCommand } from './commands';
import type { Command } from './commands';
import { bearingTo, distance, headingDelta, normalizeHeading } from './geo';
import { RadarSensor } from './radar';
import { Rng } from './rng';

export interface RadioMessage {
  time: string; // zulu
  from: 'controller' | 'pilot' | 'system';
  callsign?: string;
  text: string;
}

export interface IssueResult {
  ok: boolean;
  callsign?: string;
  readback?: string;
  error?: string;
}

export interface Conflict {
  a: string;
  b: string;
}

export interface SimulationOptions {
  seed?: number;
  /** Spawn random traffic over time. Off in tests that want a quiet sky. */
  traffic?: boolean;
  initialTraffic?: number;
}

/** Radius beyond which aircraft leave our airspace, NM. */
export const AIRSPACE_RADIUS_NM = 30;
/** GUESS: terminal radar minimums (3 NM / 1,000 ft) used for the conflict alert. */
export const SEPARATION_NM = 3;
export const SEPARATION_FT = 1000;

export class Simulation {
  readonly airport: Airport;
  readonly clock: SimClock;
  readonly radar = new RadarSensor();
  aircraft: Aircraft[] = [];
  radio: RadioMessage[] = [];
  conflicts: Conflict[] = [];
  private rng: Rng;
  private traffic: boolean;
  private nextSpawnAt: number;
  private listeners = new Set<(m: RadioMessage) => void>();

  constructor(airport: Airport, opts: SimulationOptions = {}) {
    this.airport = airport;
    this.clock = new SimClock();
    this.rng = new Rng(opts.seed ?? Date.now());
    this.traffic = opts.traffic ?? true;
    this.nextSpawnAt = this.rng.range(60, 120);
    for (let i = 0; i < (opts.initialTraffic ?? 0); i++) this.spawnRandom(true);
  }

  /** Real seconds since last frame in; runs as many fixed steps as the clock allows. */
  update(realSeconds: number): void {
    const steps = this.clock.advance(realSeconds);
    for (let i = 0; i < steps; i++) this.step();
  }

  /** One fixed simulation step. */
  step(): void {
    const dt = this.clock.stepSeconds;
    this.clock.tick();
    for (const a of this.aircraft) a.step(dt);
    this.removeDeparted();
    this.conflicts = this.findConflicts();
    this.radar.step(dt, this.aircraft);
    if (this.traffic && this.clock.elapsed >= this.nextSpawnAt) {
      this.spawnRandom(false);
      // GUESS: a quiet rural field sees a new aircraft every 1.5 to 4 minutes.
      this.nextSpawnAt = this.clock.elapsed + this.rng.range(90, 240);
    }
  }

  callsigns(): string[] {
    return this.aircraft.map((a) => a.callsign);
  }

  find(callsign: string): Aircraft | undefined {
    const c = callsign.toUpperCase();
    return this.aircraft.find((a) => a.callsign === c);
  }

  onRadio(fn: (m: RadioMessage) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Parse and apply a controller instruction typed or spoken in normalized text form. */
  issue(text: string): IssueResult {
    const parsed = parseCommand(text);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    return this.issueCommands(parsed.callsign, parsed.commands, text.trim());
  }

  issueCommands(callsign: string, commands: Command[], said?: string): IssueResult {
    const a = this.find(callsign);
    if (!a) return { ok: false, error: `No aircraft ${callsign.toUpperCase()} on frequency` };
    this.say('controller', said ?? commands.map((c) => JSON.stringify(c)).join(' '), a.callsign);

    for (const c of commands) {
      if (c.kind === 'speed' && (c.speed < a.perf.minKt || c.speed > a.perf.maxKt)) {
        const readback = `Unable speed ${c.speed}, ${a.spoken}`;
        this.say('pilot', readback, a.callsign);
        return { ok: false, callsign: a.callsign, readback, error: `${a.type} can't fly ${c.speed} kt` };
      }
      if (c.kind === 'altitude' && c.altitude < this.airport.elevationFt + 500) {
        const readback = `Unable, that's below a safe altitude, ${a.spoken}`;
        this.say('pilot', readback, a.callsign);
        return { ok: false, callsign: a.callsign, readback, error: 'Altitude too low' };
      }
    }

    const readback = formatReadback(a.spoken, commands, a.altitude);
    for (const c of commands) {
      if (c.kind === 'heading') {
        a.targetHeading = normalizeHeading(c.heading);
        a.turnDirection = c.turn;
      } else if (c.kind === 'altitude') {
        a.targetAltitude = c.altitude;
      } else {
        a.targetSpeed = c.speed;
      }
    }
    this.say('pilot', readback, a.callsign);
    return { ok: true, callsign: a.callsign, readback };
  }

  add(init: AircraftInit): Aircraft {
    const a = new Aircraft(init);
    this.aircraft.push(a);
    return a;
  }

  private say(from: RadioMessage['from'], text: string, callsign?: string): void {
    const m: RadioMessage = { time: this.clock.zulu(), from, callsign, text };
    this.radio.push(m);
    if (this.radio.length > 200) this.radio.shift();
    for (const fn of this.listeners) fn(m);
  }

  private removeDeparted(): void {
    const keep: Aircraft[] = [];
    for (const a of this.aircraft) {
      const d = distance(a.pos, { x: 0, y: 0 });
      const outbound = Math.abs(headingDelta(bearingTo({ x: 0, y: 0 }, a.pos), a.heading)) < 90;
      if (d > AIRSPACE_RADIUS_NM + 5 || (d > AIRSPACE_RADIUS_NM && outbound)) {
        this.say('system', `${a.callsign} left the airspace`, a.callsign);
      } else {
        keep.push(a);
      }
    }
    this.aircraft = keep;
  }

  private findConflicts(): Conflict[] {
    const out: Conflict[] = [];
    const minAlt = this.airport.elevationFt + 400; // ignore traffic in the pattern / on the ground
    for (let i = 0; i < this.aircraft.length; i++) {
      for (let j = i + 1; j < this.aircraft.length; j++) {
        const a = this.aircraft[i];
        const b = this.aircraft[j];
        if (a.altitude < minAlt || b.altitude < minAlt) continue;
        if (distance(a.pos, b.pos) < SEPARATION_NM && Math.abs(a.altitude - b.altitude) < SEPARATION_FT) {
          out.push({ a: a.callsign, b: b.callsign });
        }
      }
    }
    return out;
  }

  /** Make up a plausible arrival, departure or overflight. */
  spawnRandom(initial: boolean): Aircraft {
    const rng = this.rng;
    const roll = rng.next();
    const kind = roll < 0.45 ? 'arrival' : roll < 0.75 ? 'departure' : 'overflight';
    const type = rng.pick(['C172', 'C172', 'C172', 'PA28', 'PA28', 'SR22', 'BE20', 'CRJ2']);
    const ids = type === 'CRJ2' ? airlineCallsign(rng) : generalAviationCallsign(rng);
    if (this.find(ids.callsign)) return this.spawnRandom(initial);
    const perf = new Aircraft({ ...ids, type, pos: { x: 0, y: 0 }, heading: 360, altitude: 0, speed: 0 }).perf;
    const elev = this.airport.elevationFt;
    const flightRule: 'IFR' | 'VFR' = type === 'CRJ2' || type === 'BE20' ? 'IFR' : rng.next() < 0.3 ? 'IFR' : 'VFR';

    let init: AircraftInit;
    let checkIn: string;
    if (kind === 'departure' && !initial) {
      // GUESS: runway 27 in use (no wind model yet), aircraft pop up on radar ~400 ft AGL.
      const rwy = this.airport.runways[0].ends[1];
      const climbTo = flightRule === 'IFR' ? 4000 : 3500;
      init = { ...ids, type, flightRule, pos: { ...rwy.threshold }, heading: rwy.heading, altitude: elev + 400, speed: perf.approachKt + 15 };
      const a = this.add(init);
      a.targetAltitude = climbTo;
      a.targetSpeed = perf.cruiseKt;
      checkIn = `Millbrook, ${ids.spoken}, departing runway ${rwy.id}, climbing to ${climbTo}`;
      this.say('pilot', checkIn, ids.callsign);
      return a;
    }

    const dist = initial ? rng.range(8, 22) : AIRSPACE_RADIUS_NM - 1;
    const bearing = rng.range(0, 360);
    const r = (bearing * Math.PI) / 180;
    const pos = { x: Math.sin(r) * dist, y: Math.cos(r) * dist };
    let heading = bearingTo(pos, { x: 0, y: 0 });
    let altitude: number;
    if (kind === 'overflight') {
      heading = normalizeHeading(heading + rng.range(-35, 35));
      // VFR at odd/even thousands + 500 by direction (hemispheric rule); IFR on the thousands.
      const eastbound = heading < 180;
      const light = perf.cruiseKt < 150; // GUESS: trainers rarely cruise above ~8,000 ft
      const base = eastbound ? rng.pick(light ? [3000, 5000, 7000] : [5000, 7000, 9000]) : rng.pick(light ? [4000, 6000] : [6000, 8000, 10000]);
      altitude = flightRule === 'VFR' ? base + 500 : base;
    } else {
      heading = normalizeHeading(heading + rng.range(-8, 8));
      altitude = Math.round(rng.range(3000, 6000) / 500) * 500;
    }
    init = { ...ids, type, flightRule, pos, heading, altitude, speed: perf.cruiseKt };
    const a = this.add(init);
    const miles = Math.round(dist);
    const dir = compassPoint(bearing);
    checkIn =
      kind === 'overflight'
        ? `Millbrook Approach, ${ids.spoken}, ${miles} miles ${dir}, ${altitude}, passing through`
        : `Millbrook Approach, ${ids.spoken}, ${miles} miles ${dir} at ${altitude}, inbound for landing`;
    this.say('pilot', checkIn, ids.callsign);
    return a;
  }
}

function compassPoint(bearing: number): string {
  const pts = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
  return pts[Math.round(normalizeHeading(bearing) / 45) % 8];
}
