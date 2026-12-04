import { describe, expect, it } from 'vitest';
import { MILLBROOK } from './airport';
import { findTaxiRoute } from './ground';
import { parseCommand } from './commands';
import { Simulation, flightStatus } from './simulation';

const quiet = () => new Simulation(MILLBROOK, { seed: 7, traffic: false });
const run = (sim: Simulation, seconds: number) => {
  for (let t = 0; t < seconds; t += sim.clock.stepSeconds) sim.step();
};
const runUntil = (sim: Simulation, seconds: number, done: () => boolean) => {
  for (let t = 0; t < seconds && !done(); t += sim.clock.stepSeconds) sim.step();
};

describe('parser: tower and ground', () => {
  it('parses canonical and natural forms', () => {
    expect(parseCommand('N1 land 27')).toEqual({ ok: true, callsign: 'N1', commands: [{ kind: 'land', runway: '27' }] });
    expect(parseCommand('N1 runway 27 cleared for takeoff')).toEqual({ ok: true, callsign: 'N1', commands: [{ kind: 'takeoff', runway: '27' }] });
    expect(parseCommand('N1 cleared to land runway 9')).toEqual({ ok: true, callsign: 'N1', commands: [{ kind: 'land', runway: '09' }] });
    expect(parseCommand('N1 taxi runway 27 via B A')).toEqual({ ok: true, callsign: 'N1', commands: [{ kind: 'taxi', dest: '27', via: ['B', 'A'] }] });
    expect(parseCommand('N1 proceed direct cedar descend 3000')).toEqual({
      ok: true, callsign: 'N1', commands: [{ kind: 'direct', fix: 'CEDAR' }, { kind: 'altitude', altitude: 3000 }],
    });
  });
});

describe('taxi routes', () => {
  it('goes from the ramp to the hold-short line for 27 via Bravo and Alpha', () => {
    const r = findTaxiRoute(MILLBROOK.ground, 'P1', 'H4', ['B', 'A']);
    expect(r).toEqual(['P1', 'B1', 'AB', 'A3', 'A4', 'H4']);
  });
  it('never taxis along the runway', () => {
    const r = findTaxiRoute(MILLBROOK.ground, 'H3', 'H4', [])!;
    expect(r.some((n) => n.startsWith('R'))).toBe(false);
  });
});

describe('direct to a fix', () => {
  it('turns toward the fix and holds there if an arrival', () => {
    const sim = quiet();
    const a = sim.add({ callsign: 'N1', spoken: 'November One', type: 'C172', intent: 'arrival', pos: { x: 0, y: 10 }, heading: 180, altitude: 3000, speed: 110 });
    a.ownNav = false;
    expect(sim.issue('N1 direct MAPLE').ok).toBe(true);
    run(sim, 60);
    expect(a.heading).toBeGreaterThan(80);
    expect(a.heading).toBeLessThan(160);
    runUntil(sim, 900, () => a.holding);
    expect(a.holding).toBe(true);
  });
  it('says again for an unknown fix', () => {
    const sim = quiet();
    sim.add({ callsign: 'N1', spoken: 'November One', type: 'C172', pos: { x: 0, y: 10 }, heading: 180, altitude: 3000, speed: 110 });
    const r = sim.issue('N1 direct NOWHERE');
    expect(r.ok).toBe(false);
    expect(r.readback).toMatch(/Say again/);
  });
});

describe('arrival', () => {
  it('flies the visual approach, lands, exits and taxis to the ramp', () => {
    const sim = quiet();
    const a = sim.add({ callsign: 'N1', spoken: 'November One', type: 'C172', intent: 'arrival', pos: { x: 8, y: 6 }, heading: 225, altitude: 3500, speed: 110 });
    expect(sim.issue('N1 cleared visual approach runway 27').ok).toBe(true);
    runUntil(sim, 1200, () => !!a.approach?.established);
    expect(a.approach?.established).toBe(true);
    runUntil(sim, 1200, () => sim.radio.some((m) => /final/.test(m.text)));
    expect(sim.radio.at(-1)!.text).toMatch(/mile final runway two seven/);
    expect(sim.issue('N1 runway 27 cleared to land').ok).toBe(true);
    runUntil(sim, 1200, () => a.onGround);
    expect(a.phase).toBe('rollout');
    expect(sim.onRunway(a.pos)).toBe(true);
    runUntil(sim, 300, () => a.phase === 'clear');
    expect(a.phase).toBe('clear');
    expect(sim.onRunway(a.pos)).toBe(false);
    expect(sim.radio.at(-1)!.text).toMatch(/clear of runway two seven at Alpha/);
    expect(sim.issue('N1 taxi ramp via A B').ok).toBe(true);
    runUntil(sim, 600, () => a.phase === 'shutdown');
    expect(a.phase).toBe('shutdown');
    run(sim, 40);
    expect(sim.find('N1')).toBeUndefined();
  });

  it('goes around without a landing clearance', () => {
    const sim = quiet();
    const a = sim.add({ callsign: 'N1', spoken: 'November One', type: 'C172', intent: 'arrival', pos: { x: 4, y: 0 }, heading: 270, altitude: 620 + 4 * 318, speed: 70 });
    sim.issue('N1 approach 27');
    runUntil(sim, 600, () => sim.radio.some((m) => /going around/.test(m.text)));
    expect(sim.radio.at(-1)!.text).toMatch(/going around, no landing clearance/);
    expect(a.onGround).toBe(false);
    expect(a.approach).toBeUndefined();
    run(sim, 60);
    expect(a.altitude).toBeGreaterThan(1000);
  });

  it('goes around if the runway is occupied', () => {
    const sim = quiet();
    const dep = sim.add({ callsign: 'N2', spoken: 'November Two', type: 'C172', intent: 'departure', phase: 'parked', pos: { ...MILLBROOK.ground.nodes.H4.pos }, heading: 180, altitude: 620, speed: 0 });
    sim.issue('N2 taxi runway 27');
    run(sim, 2);
    sim.issue('N2 line up and wait runway 27');
    runUntil(sim, 60, () => dep.phase === 'lineup');
    expect(dep.phase).toBe('lineup');
    const a = sim.add({ callsign: 'N1', spoken: 'November One', type: 'C172', intent: 'arrival', pos: { x: 3, y: 0 }, heading: 270, altitude: 620 + 2.6 * 318, speed: 70 });
    sim.issue('N1 cleared to land runway 27');
    runUntil(sim, 600, () => sim.radio.some((m) => /going around/.test(m.text)));
    expect(sim.radio.at(-1)!.text).toMatch(/traffic on the runway/);
    expect(a.onGround).toBe(false);
  });
});

describe('departure', () => {
  it('taxis, holds short, takes off and climbs', () => {
    const sim = quiet();
    const a = sim.add({ callsign: 'N3', spoken: 'November Three', type: 'C172', intent: 'departure', phase: 'parked', flightRule: 'IFR', pos: { ...MILLBROOK.ground.nodes.P2.pos }, heading: 180, altitude: 620, speed: 0 });
    a.exitFix = 'CEDAR';
    a.initialClimb = 4000;
    expect(sim.issue('N3 heading 270').ok).toBe(false); // on the ground
    expect(sim.issue('N3 cleared for takeoff').ok).toBe(false); // still at the ramp
    expect(sim.issue('N3 taxi to runway 27 via bravo alpha').ok).toBe(true);
    expect(flightStatus(a)).toBe('TAXI RWY 27');
    runUntil(sim, 600, () => a.phase === 'holdShort');
    expect(a.phase).toBe('holdShort');
    expect(sim.radio.at(-1)!.text).toMatch(/holding short runway two seven, ready for departure/);
    expect(sim.radar.tracks.has('N3')).toBe(false); // not on radar while on the ground
    const r = sim.issue('N3 runway 27 cleared for takeoff');
    expect(r.readback).toBe('Runway two seven, cleared for takeoff, November Three');
    runUntil(sim, 300, () => !a.onGround);
    expect(a.phase).toBe('airborne');
    expect(a.heading).toBe(270);
    run(sim, 120);
    expect(a.altitude).toBeGreaterThan(1500);
    expect(sim.radar.tracks.has('N3')).toBe(true);
    expect(sim.issue('N3 proceed direct CEDAR').ok).toBe(true);
  });
});

describe('traffic', () => {
  it('keeps the number of aircraft low', () => {
    const sim = new Simulation(MILLBROOK, { seed: 3, initialTraffic: 2 });
    let most = 0;
    for (let i = 0; i < 60 * 60 * 4; i++) {
      sim.step();
      most = Math.max(most, sim.aircraft.filter((a) => a.phase !== 'shutdown').length);
    }
    expect(most).toBeLessThanOrEqual(3);
    expect(new Set(sim.aircraft.map((a) => a.intent)).size).toBeGreaterThan(0);
  });
});
