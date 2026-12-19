import { Aircraft } from './aircraft';
import type { AircraftInit, Intent } from './aircraft';
import type { Airport, Fix, RunwayEnd } from './airport';
import { findFix, findRunwayEnd, spokenFix } from './airport';
import { airlineCallsign, generalAviationCallsign } from './callsigns';
import { SimClock } from './clock';
import { formatReadback, parseCommand, spokenAltitude, spokenRunway } from './commands';
import type { Command } from './commands';
import type { Vec2 } from './geo';
import { FEET_PER_NM, bearingTo, distance, headingDelta, headingToVector, normalizeHeading } from './geo';
import { findTaxiRoute, nearestNode } from './ground';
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
  /** Most aircraft in the game at once. */
  maxTraffic?: number;
}

/** Radius beyond which aircraft leave our airspace, NM. */
export const AIRSPACE_RADIUS_NM = 30;
/** GUESS: terminal radar minimums (3 NM / 1,000 ft) used for the conflict alert. */
export const SEPARATION_NM = 3;
export const SEPARATION_FT = 1000;
/** GUESS: easy traffic for now. At most three aircraft, a new one every 2.5 to 5 minutes. */
export const DEFAULT_MAX_TRAFFIC = 3;
export const TAXI_KT = 15;
/** GUESS: one acceleration / braking figure for every type on the ground, kt per second. */
const GROUND_ACCEL = 4;
/** Feet per NM on a 3 degree glide path. */
const GLIDE_FT_PER_NM = 318;

export class Simulation {
  readonly airport: Airport;
  readonly clock: SimClock;
  readonly radar = new RadarSensor();
  aircraft: Aircraft[] = [];
  radio: RadioMessage[] = [];
  conflicts: Conflict[] = [];
  /** Something on the runway while another aircraft is on short final or rolling. */
  runwayAlert: string[] = [];
  maxTraffic: number;
  private rng: Rng;
  private traffic: boolean;
  private nextSpawnAt: number;
  private listeners = new Set<(m: RadioMessage) => void>();

  constructor(airport: Airport, opts: SimulationOptions = {}) {
    this.airport = airport;
    this.clock = new SimClock();
    this.rng = new Rng(opts.seed ?? Date.now());
    this.traffic = opts.traffic ?? true;
    this.maxTraffic = opts.maxTraffic ?? DEFAULT_MAX_TRAFFIC;
    this.nextSpawnAt = this.rng.range(90, 150);
    const kinds: Intent[] = ['arrival', 'departure', 'overflight'];
    for (let i = 0; i < (opts.initialTraffic ?? 0); i++) this.spawn(kinds[i % kinds.length], true);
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
    for (const a of this.aircraft) {
      if (a.onGround) {
        this.stepGround(a, dt);
      } else {
        this.navigate(a);
        a.step(dt);
        if (a.approach) this.checkLanding(a);
      }
    }
    this.removeFinished(dt);
    this.conflicts = this.findConflicts();
    this.runwayAlert = this.findRunwayAlert();
    this.radar.step(dt, this.aircraft.filter((a) => !a.onGround));
    if (this.traffic && this.clock.elapsed >= this.nextSpawnAt) {
      if (this.activeCount() < this.maxTraffic) this.spawnRandom(false);
      this.nextSpawnAt = this.clock.elapsed + this.rng.range(150, 300);
    }
  }

  callsigns(): string[] {
    return this.aircraft.map((a) => a.callsign);
  }

  /** Fix names for the voice recogniser. */
  fixNames(): { id: string; say: string[] }[] {
    return this.airport.fixes.map((f) => ({ id: f.id, say: f.say }));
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

    const unable = (reason: string, error: string): IssueResult => {
      const readback = `Unable, ${reason}, ${a.spoken}`;
      this.say('pilot', readback, a.callsign);
      return { ok: false, callsign: a.callsign, readback, error };
    };

    // Check everything first so a transmission is either all accepted or all refused.
    for (const c of commands) {
      const air = ['heading', 'altitude', 'speed', 'direct', 'approach', 'land', 'goAround'];
      const ground = ['taxi', 'takeoff', 'lineup', 'holdPosition', 'continueTaxi'];
      if (air.includes(c.kind) && a.onGround) return unable("we're on the ground", `${a.callsign} is on the ground`);
      if (ground.includes(c.kind) && !a.onGround) return unable("we're airborne", `${a.callsign} is airborne`);
      if (c.kind === 'speed' && (c.speed < a.perf.minKt || c.speed > a.perf.maxKt)) {
        return unable(`speed ${c.speed}`, `${a.type} can't fly ${c.speed} kt`);
      }
      if (c.kind === 'altitude' && c.altitude < this.airport.elevationFt + 500) {
        return unable("that's below a safe altitude", 'Altitude too low');
      }
      if (c.kind === 'direct' && !findFix(this.airport, c.fix)) {
        const readback = `Say again the fix for ${a.spoken}`;
        this.say('pilot', readback, a.callsign);
        return { ok: false, callsign: a.callsign, readback, error: `No fix called ${c.fix}` };
      }
      if ((c.kind === 'approach' || c.kind === 'land') && c.runway && !findRunwayEnd(this.airport, c.runway)) {
        return unable(`there's no ${spokenRunway(c.runway)} here`, `No runway ${c.runway}`);
      }
      if (c.kind === 'goAround' && !a.approach) return unable("we're not on approach", 'Not on approach');
      if (c.kind === 'taxi') {
        if (a.phase === 'takeoff' || a.phase === 'rollout' || a.phase === 'lineup' || a.phase === 'shutdown') {
          return unable("we're on the runway", `${a.callsign} can't taxi now`);
        }
        if (c.dest !== 'RAMP' && !this.airport.ground.holdFor[c.dest]) {
          return unable(`there's no ${spokenRunway(c.dest)} here`, `No runway ${c.dest}`);
        }
      }
      if (c.kind === 'takeoff' || c.kind === 'lineup') {
        const rwy = this.departureRunway(a);
        if (!rwy) return unable('we need to taxi to the runway first', `${a.callsign} isn't taxiing to a runway`);
        if (c.runway && c.runway !== rwy) return unable(`we're at ${spokenRunway(rwy)}`, `${a.callsign} is at runway ${rwy}`);
        if (a.phase === 'takeoff') return unable("we're already rolling", 'Already rolling');
      }
    }

    for (const c of commands) this.apply(a, c);

    const fixName = (id: string) => {
      const f = findFix(this.airport, id);
      return f ? spokenFix(f) : id;
    };
    const runway = a.approach?.runway ?? this.departureRunway(a) ?? this.airport.activeRunway;
    const readback = formatReadback(a.spoken, commands, a.altitude, { fixName, runway });
    this.say('pilot', readback, a.callsign);
    return { ok: true, callsign: a.callsign, readback };
  }

  private apply(a: Aircraft, c: Command): void {
    const g = this.airport.ground;
    switch (c.kind) {
      case 'heading':
        a.targetHeading = normalizeHeading(c.heading);
        a.turnDirection = c.turn;
        a.ownNav = false;
        a.direct = undefined;
        a.holding = false;
        a.approach = undefined; // vectors off the approach cancel it
        return;
      case 'altitude':
        a.targetAltitude = c.altitude;
        return;
      case 'speed':
        a.targetSpeed = c.speed;
        return;
      case 'direct':
        a.direct = c.fix.toUpperCase();
        a.holding = false;
        a.approach = undefined;
        a.turnDirection = undefined;
        return;
      case 'approach': {
        const runway = c.runway ?? a.clearedToLand ?? this.airport.activeRunway;
        if (a.approach?.runway !== runway) a.approach = { runway, established: false };
        a.holding = false;
        a.direct = undefined;
        a.turnDirection = undefined;
        return;
      }
      case 'land': {
        const runway = c.runway ?? a.approach?.runway ?? this.airport.activeRunway;
        // At a small field a landing clearance also clears the pilot to fly to the runway.
        if (a.approach?.runway !== runway) a.approach = { runway, established: false };
        a.clearedToLand = runway;
        a.holding = false;
        a.direct = undefined;
        a.turnDirection = undefined;
        return;
      }
      case 'goAround':
        this.goAround(a, '');
        return;
      case 'taxi': {
        const from = a.phase === 'taxi' && a.taxi ? a.taxi.path[Math.min(a.taxi.next, a.taxi.path.length - 1)] : nearestNode(g, a.pos);
        const to = c.dest === 'RAMP' ? this.freeStand(a) : g.holdFor[c.dest];
        const path = findTaxiRoute(g, from, to, c.via) ?? [to];
        a.taxi = { dest: c.dest, via: c.via, path, next: 0, holding: false };
        if (c.dest === 'RAMP' || this.departureRunway(a) !== c.dest) {
          a.clearedForTakeoff = undefined;
          a.lineUpAndWait = undefined;
        }
        a.phase = 'taxi';
        a.calls.delete('holdShort');
        return;
      }
      case 'takeoff':
      case 'lineup': {
        const rwy = this.departureRunway(a)!;
        if (c.kind === 'takeoff') a.clearedForTakeoff = rwy;
        else a.lineUpAndWait = rwy;
        if (a.phase === 'holdShort') this.enterRunway(a, rwy);
        else if (a.phase === 'lineup' && c.kind === 'takeoff') a.phase = 'takeoff';
        return;
      }
      case 'holdPosition':
        if (a.taxi) a.taxi.holding = true;
        return;
      case 'continueTaxi':
        if (a.taxi) a.taxi.holding = false;
        return;
    }
  }

  add(init: AircraftInit): Aircraft {
    const a = new Aircraft(init);
    this.aircraft.push(a);
    return a;
  }

  /** The runway a departure is headed for or sitting on, if any. */
  departureRunway(a: Aircraft): string | undefined {
    if (a.phase === 'lineup' || a.phase === 'takeoff') return a.clearedForTakeoff ?? a.lineUpAndWait;
    if (a.phase === 'holdShort' || a.phase === 'taxi') {
      const d = a.taxi?.dest;
      if (d && d !== 'RAMP' && d !== 'EXIT') return d.replace('ENTER:', '');
    }
    return undefined;
  }

  /** Is anything other than `except` on the runway surface? */
  runwayOccupiedBy(except?: Aircraft): Aircraft | undefined {
    return this.aircraft.find((o) => o !== except && o.onGround && this.onRunway(o.pos));
  }

  onRunway(p: Vec2): boolean {
    const rwy = this.airport.runways[0];
    const [a, b] = rwy.ends;
    const len = distance(a.threshold, b.threshold);
    const d = headingToVector(a.heading);
    const r = { x: p.x - a.threshold.x, y: p.y - a.threshold.y };
    const along = r.x * d.x + r.y * d.y;
    const lateral = Math.abs(r.x * d.y - r.y * d.x);
    return along > -0.02 && along < len + 0.02 && lateral < 150 / FEET_PER_NM;
  }

  private say(from: RadioMessage['from'], text: string, callsign?: string): void {
    const m: RadioMessage = { time: this.clock.zulu(), from, callsign, text };
    this.radio.push(m);
    if (this.radio.length > 200) this.radio.shift();
    for (const fn of this.listeners) fn(m);
  }

  private pilotCall(a: Aircraft, key: string, text: string): void {
    if (a.calls.has(key)) return;
    a.calls.add(key);
    this.say('pilot', text, a.callsign);
  }

  // ---------------------------------------------------------------- airborne

  /** Lateral navigation: approach, holding, direct-to or the pilot's own route. */
  private navigate(a: Aircraft): void {
    if (a.approach) {
      this.flyApproach(a);
      return;
    }
    if (a.holding) {
      // GUESS: a simple right-hand orbit over the fix instead of a racetrack pattern.
      a.targetHeading = normalizeHeading(a.heading + 45);
      a.turnDirection = 'right';
      return;
    }
    if (a.intent === 'departure' && !a.direct && distance(a.pos, { x: 0, y: 0 }) < 2) return; // runway heading at first
    const fixId = a.direct ?? (a.ownNav ? a.ownRoute[0] : undefined);
    if (!fixId) return;
    const fix = findFix(this.airport, fixId);
    if (!fix) {
      a.direct = undefined;
      a.ownRoute.shift();
      return;
    }
    const brg = bearingTo(a.pos, fix.pos);
    const d = distance(a.pos, fix.pos);
    const passed = d < 0.5 || (d < 2 && Math.abs(headingDelta(a.heading, brg)) > 90);
    if (!passed) {
      a.targetHeading = brg;
      a.turnDirection = undefined;
      return;
    }
    if (a.direct) {
      a.direct = undefined;
      if (a.intent === 'arrival') {
        this.startHolding(a, fix);
      } else {
        // Back on their own way out.
        a.ownNav = true;
        a.ownRoute = a.exitFix && a.exitFix !== fix.id ? [a.exitFix] : [];
      }
      return;
    }
    a.ownRoute.shift();
    if (a.ownRoute.length === 0 && a.intent === 'arrival') this.startHolding(a, fix);
  }

  private startHolding(a: Aircraft, fix: Fix): void {
    a.holding = true;
    const where = fix.kind === 'vor' ? `over ${spokenFix(fix)}` : `at ${spokenFix(fix)}`;
    a.calls.delete('holding');
    this.pilotCall(a, 'holding', `${this.airport.radioName} Approach, ${a.spoken}, ${where}, entering hold, request the visual approach`);
  }

  /** Geometry of an aircraft relative to a runway's final approach course. */
  private finalGeometry(a: Aircraft, end: RunwayEnd): { along: number; lateral: number } {
    const d = headingToVector(end.heading);
    const r = { x: a.pos.x - end.threshold.x, y: a.pos.y - end.threshold.y };
    const along = -(r.x * d.x + r.y * d.y); // NM before the threshold
    const lateral = r.x * d.y - r.y * d.x; // NM right of course (facing the runway)
    return { along, lateral };
  }

  /**
   * GUESS: a "visual approach" the pilot flies on their own. If they're not lined
   * up they fly to a point on final (5 NM, 7 NM for fast types), descending to
   * 1,500 ft above the field, then follow the centreline and a 3 degree glide path.
   */
  private flyApproach(a: Aircraft): void {
    const ap = a.approach!;
    const end = findRunwayEnd(this.airport, ap.runway)!;
    const elev = this.airport.elevationFt;
    const { along, lateral } = this.finalGeometry(a, end);
    const glide = (nm: number) => elev + 50 + Math.max(0, nm) * GLIDE_FT_PER_NM;

    if (!ap.established) {
      const joinNm = a.perf.approachKt > 100 ? 7 : 5;
      const out = headingToVector(end.heading + 180);
      const join = { x: end.threshold.x + out.x * joinNm, y: end.threshold.y + out.y * joinNm };
      const lined = along > 1 && along < 20 && Math.abs(lateral) < 0.6 && Math.abs(headingDelta(a.heading, end.heading)) < 75;
      if (lined || distance(a.pos, join) < 0.8) {
        ap.established = true;
      } else {
        a.targetHeading = bearingTo(a.pos, join);
        a.turnDirection = undefined;
        a.targetAltitude = Math.min(a.targetAltitude, Math.max(elev + 1500, glide(distance(a.pos, end.threshold))));
        return;
      }
    }

    a.targetHeading = normalizeHeading(end.heading - Math.max(-35, Math.min(35, lateral * 60)));
    a.turnDirection = undefined;
    a.targetAltitude = Math.min(a.targetAltitude, glide(along));
    if (along < 4) a.targetSpeed = a.perf.approachKt;
    else if (along < 10) a.targetSpeed = Math.min(a.targetSpeed, a.perf.approachKt + 30);

    if (along < 8 && along > 1.5 && !a.clearedToLand) {
      const miles = Math.max(2, Math.round(along));
      this.pilotCall(a, 'final', `${this.airport.radioName} Tower, ${a.spoken}, ${miles} mile final ${spokenRunway(end.id)}`);
    }
  }

  /** Go-around checks on short final, and touchdown. */
  private checkLanding(a: Aircraft): void {
    const ap = a.approach!;
    if (!ap.established) return;
    const end = findRunwayEnd(this.airport, ap.runway)!;
    const elev = this.airport.elevationFt;
    const { along, lateral } = this.finalGeometry(a, end);
    if (along < 0.5 && along > 0) {
      let reason = '';
      if (a.clearedToLand !== ap.runway) reason = 'no landing clearance';
      else if (this.runwayOccupiedBy(a)) reason = 'traffic on the runway';
      else if (a.altitude - elev > 450) reason = 'too high';
      else if (Math.abs(lateral) > 0.25) reason = 'not lined up';
      if (reason) {
        this.goAround(a, reason);
        return;
      }
    }
    if (along <= 0 && (a.altitude <= elev + 60 || along < -0.2)) this.touchDown(a, end);
  }

  private goAround(a: Aircraft, reason: string): void {
    const rwy = a.approach ? findRunwayEnd(this.airport, a.approach.runway) : undefined;
    a.approach = undefined;
    a.clearedToLand = undefined;
    a.holding = false;
    a.direct = undefined;
    a.ownNav = false;
    a.calls.delete('final');
    if (rwy) a.targetHeading = rwy.heading;
    a.turnDirection = undefined;
    a.targetAltitude = Math.max(a.targetAltitude, Math.ceil((this.airport.elevationFt + 1500) / 500) * 500);
    a.targetSpeed = a.perf.approachKt + 30;
    if (reason) this.say('pilot', `${this.airport.radioName} Tower, ${a.spoken}, going around, ${reason}`, a.callsign);
  }

  private touchDown(a: Aircraft, end: RunwayEnd): void {
    const g = this.airport.ground;
    const d = headingToVector(end.heading);
    const { along } = this.finalGeometry(a, end);
    // Snap onto the centreline.
    a.pos = { x: end.threshold.x - d.x * along, y: end.threshold.y - d.y * along };
    a.heading = end.heading;
    a.targetHeading = end.heading;
    a.altitude = this.airport.elevationFt;
    a.targetAltitude = a.altitude;
    a.verticalSpeed = 0;
    a.phase = 'rollout';
    a.approach = undefined;
    a.clearedToLand = undefined;
    a.holding = false;

    // First exit the aircraft can make at a normal braking rate.
    const v = a.speed;
    const stopNm = (v * v - TAXI_KT * TAXI_KT) / (2 * GROUND_ACCEL) / 3600;
    const ahead = g.exits
      .map((e) => {
        const p = g.nodes[e.runwayNode].pos;
        return { e, dist: (p.x - a.pos.x) * d.x + (p.y - a.pos.y) * d.y };
      })
      .filter((x) => x.dist > 0)
      .sort((x, y) => x.dist - y.dist);
    const pick = ahead.find((x) => x.dist >= stopNm) ?? ahead[ahead.length - 1];
    if (!pick) {
      a.phase = 'clear';
      return;
    }
    a.taxi = {
      dest: 'EXIT',
      via: [],
      path: [pick.e.runwayNode, pick.e.holdNode, pick.e.clearNode],
      next: 0,
      holding: false,
      label: pick.e.name,
    };
    a.calls.add('landed');
  }

  // ------------------------------------------------------------------ ground

  private stepGround(a: Aircraft, dt: number): void {
    switch (a.phase) {
      case 'parked':
      case 'holdShort':
      case 'clear':
      case 'lineup':
      case 'shutdown':
        a.speed = 0;
        return;
      case 'takeoff':
        this.takeoffRoll(a, dt);
        return;
      case 'rollout': {
        // Brake on the runway centreline, then follow the exit like a taxi route.
        a.speed = Math.max(TAXI_KT, a.speed - GROUND_ACCEL * dt);
        if (a.speed > TAXI_KT + 0.5) {
          const v = headingToVector(a.heading);
          const nm = (a.speed / 3600) * dt;
          const exitNode = this.airport.ground.nodes[a.taxi!.path[0]].pos;
          const ahead = (exitNode.x - a.pos.x) * v.x + (exitNode.y - a.pos.y) * v.y;
          if (ahead > nm) {
            a.pos = { x: a.pos.x + v.x * nm, y: a.pos.y + v.y * nm };
            return;
          }
        }
        a.phase = 'taxi';
        return;
      }
      case 'taxi':
        this.followTaxiRoute(a, dt);
        return;
      case 'airborne':
        return;
    }
  }

  private followTaxiRoute(a: Aircraft, dt: number): void {
    const t = a.taxi;
    if (!t) {
      a.phase = 'clear';
      return;
    }
    const nodes = this.airport.ground.nodes;
    let target = TAXI_KT;
    if (t.holding || this.trafficAhead(a)) target = 0;
    const dv = target - a.speed;
    a.speed += Math.max(-GROUND_ACCEL * dt, Math.min(GROUND_ACCEL * dt, dv));
    let remaining = (a.speed / 3600) * dt;
    while (remaining > 0 && t.next < t.path.length) {
      const p = nodes[t.path[t.next]].pos;
      const d = distance(a.pos, p);
      if (d > 1e-6) a.heading = bearingTo(a.pos, p);
      if (d <= remaining) {
        a.pos = { ...p };
        remaining -= d;
        t.next++;
      } else {
        const k = remaining / d;
        a.pos = { x: a.pos.x + (p.x - a.pos.x) * k, y: a.pos.y + (p.y - a.pos.y) * k };
        remaining = 0;
      }
    }
    a.targetHeading = a.heading;
    if (t.next >= t.path.length) this.arrived(a);
  }

  /** Another aircraft on the ground just ahead going roughly the same way. */
  private trafficAhead(a: Aircraft): boolean {
    const v = headingToVector(a.heading);
    for (const o of this.aircraft) {
      if (o === a || !o.onGround) continue;
      const dx = o.pos.x - a.pos.x;
      const dy = o.pos.y - a.pos.y;
      const d = Math.hypot(dx, dy);
      if (d > 250 / FEET_PER_NM || d < 1e-6) continue;
      const cos = (dx * v.x + dy * v.y) / d;
      if (cos > 0.7 && (o.speed < a.speed || o.phase !== 'taxi')) return true;
    }
    return false;
  }

  /** End of a taxi route. */
  private arrived(a: Aircraft): void {
    const t = a.taxi!;
    a.speed = 0;
    const tower = `${this.airport.radioName} Tower`;
    if (t.dest === 'RAMP') {
      a.phase = 'shutdown';
      a.removeIn = 30;
      this.say('system', `${a.callsign} parked at the ramp`, a.callsign);
      return;
    }
    if (t.dest === 'EXIT') {
      a.phase = 'clear';
      const rwy = this.airport.activeRunway;
      this.pilotCall(a, 'clear', `${this.airport.radioName} Ground, ${a.spoken}, clear of ${spokenRunway(rwy)} at ${t.label ?? 'the taxiway'}, taxi to the ramp`);
      return;
    }
    if (t.dest.startsWith('ENTER:')) {
      const rwy = t.dest.slice(6);
      const end = findRunwayEnd(this.airport, rwy)!;
      a.heading = end.heading;
      a.targetHeading = end.heading;
      a.phase = a.clearedForTakeoff === rwy ? 'takeoff' : 'lineup';
      return;
    }
    // Reached the hold-short line for a runway.
    const rwy = t.dest;
    if (a.clearedForTakeoff === rwy || a.lineUpAndWait === rwy) {
      this.enterRunway(a, rwy);
      return;
    }
    a.phase = 'holdShort';
    this.pilotCall(a, 'holdShort', `${tower}, ${a.spoken}, holding short ${spokenRunway(rwy)}, ready for departure`);
  }

  /** From the hold-short line onto the runway. */
  private enterRunway(a: Aircraft, rwy: string): void {
    const g = this.airport.ground;
    const hold = a.taxi?.path[a.taxi.path.length - 1] ?? nearestNode(g, a.pos, ['hold']);
    const exit = g.exits.find((e) => e.holdNode === hold) ?? g.exits.find((e) => e.holdNode === g.holdFor[rwy])!;
    a.taxi = { dest: `ENTER:${rwy}`, via: [], path: [exit.runwayNode], next: 0, holding: false };
    a.phase = 'taxi';
  }

  private takeoffRoll(a: Aircraft, dt: number): void {
    const rotate = a.perf.approachKt * 0.9;
    a.speed += GROUND_ACCEL * dt;
    const v = headingToVector(a.heading);
    const nm = (a.speed / 3600) * dt;
    a.pos = { x: a.pos.x + v.x * nm, y: a.pos.y + v.y * nm };
    if (a.speed < rotate) return;
    a.phase = 'airborne';
    a.taxi = undefined;
    a.clearedForTakeoff = undefined;
    a.lineUpAndWait = undefined;
    a.targetHeading = a.heading;
    a.targetAltitude = a.initialClimb;
    a.targetSpeed = a.perf.cruiseKt;
    // GUESS: VFR departures turn on course on their own after 2 NM; IFR ones fly
    // runway heading until the controller turns them or sends them direct.
    a.ownNav = a.flightRule === 'VFR';
    a.ownRoute = a.exitFix ? [a.exitFix] : [];
    a.altitude += 1; // leaves the ground
  }

  // ---------------------------------------------------------------- bookkeeping

  private activeCount(): number {
    return this.aircraft.filter((a) => a.phase !== 'shutdown').length;
  }

  private removeFinished(dt: number): void {
    const keep: Aircraft[] = [];
    for (const a of this.aircraft) {
      if (a.phase === 'shutdown') {
        a.removeIn -= dt;
        if (a.removeIn > 0) keep.push(a);
        continue;
      }
      if (a.onGround) {
        keep.push(a);
        continue;
      }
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
        if (a.onGround || b.onGround) continue;
        if (a.altitude < minAlt || b.altitude < minAlt) continue;
        if (distance(a.pos, b.pos) < SEPARATION_NM && Math.abs(a.altitude - b.altitude) < SEPARATION_FT) {
          out.push({ a: a.callsign, b: b.callsign });
        }
      }
    }
    return out;
  }

  /** Runway incursion style alert: something on the runway while another aircraft uses it. */
  private findRunwayAlert(): string[] {
    const users = this.aircraft.filter((a) => {
      if (a.phase === 'takeoff' || a.phase === 'rollout') return true;
      if (a.approach?.established && a.clearedToLand) {
        const end = findRunwayEnd(this.airport, a.approach.runway)!;
        const { along } = this.finalGeometry(a, end);
        return along < 2;
      }
      return false;
    });
    for (const u of users) {
      const other = this.runwayOccupiedBy(u);
      if (other) return [u.callsign, other.callsign];
    }
    return [];
  }

  private freeStand(a: Aircraft): string {
    const g = this.airport.ground;
    const taken = new Set<string>();
    for (const o of this.aircraft) {
      if (o === a) continue;
      if (o.taxi?.dest === 'RAMP') taken.add(o.taxi.path[o.taxi.path.length - 1]);
      if (o.phase === 'parked' || o.phase === 'shutdown') taken.add(nearestNode(g, o.pos, ['stand']));
    }
    return g.stands.find((s) => !taken.has(s)) ?? g.stands[0];
  }

  // ------------------------------------------------------------------ traffic

  spawnRandom(initial: boolean): Aircraft {
    const roll = this.rng.next();
    // GUESS: a rural field sees mostly locals coming and going, a few passing through.
    const kind: Intent = roll < 0.4 ? 'arrival' : roll < 0.8 ? 'departure' : 'overflight';
    return this.spawn(kind, initial);
  }

  /** Make up a plausible arrival, departure or overflight. */
  spawn(kind: Intent, initial = false): Aircraft {
    const rng = this.rng;
    const type = rng.pick(['C172', 'C172', 'C172', 'PA28', 'PA28', 'SR22', 'BE20', 'CRJ2']);
    let ids = type === 'CRJ2' ? airlineCallsign(rng) : generalAviationCallsign(rng);
    while (this.find(ids.callsign)) ids = type === 'CRJ2' ? airlineCallsign(rng) : generalAviationCallsign(rng);
    const perf = new Aircraft({ ...ids, type, pos: { x: 0, y: 0 }, heading: 360, altitude: 0, speed: 0 }).perf;
    const elev = this.airport.elevationFt;
    const flightRule: 'IFR' | 'VFR' = type === 'CRJ2' || type === 'BE20' ? 'IFR' : rng.next() < 0.3 ? 'IFR' : 'VFR';
    const gates = this.airport.fixes.filter((f) => f.gate);
    const radio = this.airport.radioName;

    if (kind === 'departure') {
      const stand = this.freeStand({} as Aircraft);
      const exit = rng.pick(gates);
      const a = this.add({
        ...ids,
        type,
        flightRule,
        intent: 'departure',
        phase: 'parked',
        pos: { ...this.airport.ground.nodes[stand].pos },
        heading: 180,
        altitude: elev,
        speed: 0,
      });
      a.exitFix = exit.id;
      a.initialClimb = flightRule === 'IFR' ? 4000 : 3500;
      a.ownNav = false;
      const plan = flightRule === 'IFR' ? `IFR to ${spokenFix(exit)}` : `VFR departure toward ${spokenFix(exit)}`;
      this.say('pilot', `${radio} Ground, ${a.spoken}, at the ramp, ready to taxi, ${plan}`, a.callsign);
      return a;
    }

    // Arrivals and overflights come in over a gate fix.
    const entry = rng.pick(gates);
    const entryBrg = bearingTo({ x: 0, y: 0 }, entry.pos);
    const entryDist = distance({ x: 0, y: 0 }, entry.pos);
    const dist = initial ? Math.min(entryDist, rng.range(14, 20)) : AIRSPACE_RADIUS_NM - 1;
    const v = headingToVector(entryBrg);
    const pos = { x: v.x * dist, y: v.y * dist };
    const ownRoute: string[] = [];
    if (distance(pos, entry.pos) > 2 && dist > entryDist) ownRoute.push(entry.id);

    let exit: Fix | undefined;
    let altitude: number;
    if (kind === 'overflight') {
      const far = gates.filter((g) => Math.abs(headingDelta(entryBrg, bearingTo({ x: 0, y: 0 }, g.pos))) > 110);
      exit = rng.pick(far.length ? far : gates.filter((g) => g !== entry));
      ownRoute.push(exit.id);
      // VFR at odd/even thousands + 500 by direction (hemispheric rule); IFR on the thousands.
      const course = bearingTo(entry.pos, exit.pos);
      const eastbound = course < 180;
      const light = perf.cruiseKt < 150; // GUESS: trainers rarely cruise above ~8,000 ft
      const base = eastbound ? rng.pick(light ? [3000, 5000, 7000] : [5000, 7000, 9000]) : rng.pick(light ? [4000, 6000] : [6000, 8000, 10000]);
      altitude = flightRule === 'VFR' ? base + 500 : base;
    } else {
      ownRoute.push('MBK');
      altitude = flightRule === 'VFR' ? rng.pick([3500, 4500]) : rng.pick([4000, 5000, 6000]);
    }
    const first = findFix(this.airport, ownRoute[0])!;
    const a = this.add({
      ...ids,
      type,
      flightRule,
      intent: kind,
      pos,
      heading: bearingTo(pos, first.pos),
      altitude,
      speed: perf.cruiseKt,
    });
    a.entryFix = entry.id;
    a.exitFix = exit?.id;
    a.ownRoute = ownRoute;
    a.ownNav = true;
    const miles = Math.round(dist);
    const dir = compassPoint(entryBrg);
    const alt = spokenAltitude(altitude);
    const checkIn =
      kind === 'overflight'
        ? `${radio} Approach, ${a.spoken}, ${miles} miles ${dir}, ${alt}, passing through to ${spokenFix(exit!)}`
        : `${radio} Approach, ${a.spoken}, ${miles} miles ${dir} at ${alt}, inbound for landing`;
    this.say('pilot', checkIn, a.callsign);
    return a;
  }
}

function compassPoint(bearing: number): string {
  const pts = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
  return pts[Math.round(normalizeHeading(bearing) / 45) % 8];
}

/** Short status for strips and tags, e.g. "TAXI RWY 27", "CLRD LAND 27". */
export function flightStatus(a: Aircraft): string {
  switch (a.phase) {
    case 'parked':
      return 'AT RAMP, READY TO TAXI';
    case 'taxi': {
      const t = a.taxi;
      if (!t) return 'TAXI';
      if (t.holding) return 'HOLDING POSITION';
      if (t.dest === 'RAMP') return 'TAXI TO RAMP';
      if (t.dest === 'EXIT') return 'EXITING RUNWAY';
      if (t.dest.startsWith('ENTER:')) return `ENTERING RWY ${t.dest.slice(6)}`;
      return `TAXI RWY ${t.dest}${a.clearedForTakeoff ? ' CLRD T/O' : ''}`;
    }
    case 'holdShort':
      return `HOLD SHORT ${a.taxi?.dest ?? ''}`.trim();
    case 'lineup':
      return `LINED UP ${a.lineUpAndWait ?? ''}`.trim();
    case 'takeoff':
      return 'TAKEOFF ROLL';
    case 'rollout':
      return 'LANDED, ROLLING OUT';
    case 'clear':
      return 'CLEAR OF RWY, WANTS RAMP';
    case 'shutdown':
      return 'PARKED';
    case 'airborne':
      break;
  }
  if (a.clearedToLand) return `CLRD TO LAND ${a.clearedToLand}`;
  if (a.approach) return a.approach.established ? `ON FINAL ${a.approach.runway}` : `VISUAL APCH ${a.approach.runway}`;
  if (a.holding) return 'HOLDING';
  if (a.direct) return `DIRECT ${a.direct}`;
  if (a.ownNav && a.ownRoute[0]) return `OWN NAV ${a.ownRoute[0]}`;
  if (a.intent === 'departure') return a.ownNav ? 'DEPARTED' : 'RWY HDG';
  return 'VECTORS';
}

/** Three-letter intent tag for the data block. */
export function intentTag(a: Aircraft): string {
  return a.intent === 'arrival' ? 'ARR' : a.intent === 'departure' ? 'DEP' : 'OVR';
}
