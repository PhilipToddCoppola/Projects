import { describe, expect, it } from 'vitest';
import { MILLBROOK } from './airport';
import { SWEEP_SECONDS } from './radar';
import { Simulation } from './simulation';

function quietSim() {
  return new Simulation(MILLBROOK, { seed: 1, traffic: false });
}

describe('Simulation', () => {
  it('applies a valid instruction and returns a readback', () => {
    const sim = quietSim();
    sim.add({ callsign: 'N123AB', spoken: 'November One Two Three Alpha Bravo', type: 'C172', pos: { x: -10, y: 0 }, heading: 90, altitude: 3000, speed: 110 });
    const r = sim.issue('N123AB turn right heading 180 descend 2500');
    expect(r.ok).toBe(true);
    expect(r.readback).toContain('descend and maintain two thousand five hundred');
    const a = sim.find('N123AB')!;
    expect(a.targetHeading).toBe(180);
    expect(a.targetAltitude).toBe(2500);
    expect(sim.radio.map((m) => m.from)).toEqual(['controller', 'pilot']);
  });

  it('pilot says unable for an impossible speed', () => {
    const sim = quietSim();
    sim.add({ callsign: 'N1', spoken: 'November One', type: 'C172', pos: { x: 0, y: 5 }, heading: 90, altitude: 3000, speed: 110 });
    const r = sim.issue('N1 speed 250');
    expect(r.ok).toBe(false);
    expect(r.readback).toMatch(/^Unable/);
    expect(sim.find('N1')!.targetSpeed).toBe(110);
  });

  it('reports unknown callsigns', () => {
    expect(quietSim().issue('N999 H090').error).toMatch(/No aircraft/);
  });

  it('runs fixed steps from real time, scaled and pausable', () => {
    const sim = quietSim();
    sim.update(1);
    expect(sim.clock.elapsed).toBeCloseTo(1);
    sim.clock.timeScale = 4;
    sim.update(1);
    expect(sim.clock.elapsed).toBeCloseTo(5);
    sim.clock.paused = true;
    sim.update(1);
    expect(sim.clock.elapsed).toBeCloseTo(5);
  });

  it('radar only repaints a target once per sweep', () => {
    const sim = quietSim();
    sim.add({ callsign: 'N1', spoken: 'November One', type: 'C172', pos: { x: 0, y: 5 }, heading: 90, altitude: 3000, speed: 120 });
    sim.step();
    const first = { ...sim.radar.tracks.get('N1')!.pos };
    sim.update(SWEEP_SECONDS / 2);
    expect(sim.radar.tracks.get('N1')!.pos).toEqual(first);
    sim.update(SWEEP_SECONDS);
    expect(sim.radar.tracks.get('N1')!.pos.x).toBeGreaterThan(first.x);
    expect(sim.radar.tracks.get('N1')!.history.length).toBe(1);
  });

  it('flags a conflict inside 3 NM and 1000 ft', () => {
    const sim = quietSim();
    sim.add({ callsign: 'N1', spoken: 'One', type: 'C172', pos: { x: -1, y: 8 }, heading: 90, altitude: 4000, speed: 100 });
    sim.add({ callsign: 'N2', spoken: 'Two', type: 'C172', pos: { x: 1, y: 8 }, heading: 270, altitude: 4500, speed: 100 });
    sim.step();
    expect(sim.conflicts).toEqual([{ a: 'N1', b: 'N2' }]);
  });

  it('removes aircraft that fly out of the airspace', () => {
    const sim = quietSim();
    sim.add({ callsign: 'N1', spoken: 'One', type: 'C172', pos: { x: 29.9, y: 0 }, heading: 90, altitude: 4000, speed: 120 });
    sim.update(10);
    expect(sim.aircraft).toHaveLength(0);
  });

  it('spawns traffic over time, reproducibly by seed', () => {
    const a = new Simulation(MILLBROOK, { seed: 42 });
    const b = new Simulation(MILLBROOK, { seed: 42 });
    for (let i = 0; i < 20 * 60 * 4; i++) {
      a.step();
      b.step();
    }
    expect(a.radio.length).toBeGreaterThan(3);
    expect(a.callsigns()).toEqual(b.callsigns());
  });
});
