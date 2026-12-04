import { describe, expect, it } from 'vitest';
import { Aircraft } from './aircraft';
import { headingDelta } from './geo';

const base = { callsign: 'N123AB', spoken: 'November One Two Three Alpha Bravo', type: 'C172', pos: { x: 0, y: 0 } };

function run(a: Aircraft, seconds: number, dt = 0.25) {
  for (let t = 0; t < seconds; t += dt) a.step(dt);
}

describe('Aircraft', () => {
  it('flies straight at its speed: 120 kt north for 30 min = 60 NM', () => {
    const a = new Aircraft({ ...base, heading: 360, altitude: 3000, speed: 120 });
    a.targetSpeed = 120;
    run(a, 1800);
    expect(a.pos.y).toBeCloseTo(60, 1);
    expect(a.pos.x).toBeCloseTo(0, 5);
  });

  it('turns at standard rate the short way', () => {
    const a = new Aircraft({ ...base, heading: 360, altitude: 3000, speed: 100 });
    a.targetHeading = 90;
    run(a, 15);
    expect(a.heading).toBeCloseTo(45, 0);
    run(a, 20);
    expect(a.heading).toBe(90);
  });

  it('honours a forced turn direction the long way round', () => {
    const a = new Aircraft({ ...base, heading: 360, altitude: 3000, speed: 100 });
    a.targetHeading = 90;
    a.turnDirection = 'left';
    run(a, 30); // 90 degrees left
    expect(a.heading).toBeCloseTo(270, 0);
    run(a, 60);
    expect(a.heading).toBe(90);
    expect(a.turnDirection).toBeUndefined();
  });

  it('climbs at its rate and levels off', () => {
    const a = new Aircraft({ ...base, heading: 90, altitude: 2000, speed: 100 });
    a.targetAltitude = 3000;
    run(a, 60);
    expect(a.altitude).toBeCloseTo(2700, 0); // C172 ~700 fpm
    expect(a.verticalSpeed).toBeGreaterThan(0);
    run(a, 60);
    expect(a.altitude).toBe(3000);
  });

  it('changes speed gradually', () => {
    const a = new Aircraft({ ...base, heading: 90, altitude: 2000, speed: 100 });
    a.targetSpeed = 80;
    run(a, 10);
    expect(a.speed).toBeCloseTo(90, 5);
  });
});

describe('headingDelta', () => {
  it('wraps across north', () => {
    expect(headingDelta(350, 10)).toBe(20);
    expect(headingDelta(10, 350)).toBe(-20);
    expect(headingDelta(90, 270)).toBe(180);
  });
});
