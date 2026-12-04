import type { Vec2 } from './geo';
import { headingToVector } from './geo';

export interface RunwayEnd {
  id: string; // e.g. "09"
  heading: number; // degrees
  threshold: Vec2; // NM from airport reference point
}

export interface Runway {
  ends: [RunwayEnd, RunwayEnd];
  lengthFt: number;
  widthFt: number;
}

export interface Fix {
  id: string;
  kind: 'vor' | 'fix';
  pos: Vec2;
}

export interface Airport {
  icao: string;
  name: string;
  elevationFt: number;
  runways: Runway[];
  fixes: Fix[];
  /** Class D surface area radius, NM (standard is 4.4 NM / 4 SM). */
  classDRadiusNm: number;
  /** Class D ceiling, feet AGL (standard is 2,500 AGL). */
  classDCeilingAgl: number;
}

function runway(idA: string, headingA: number, lengthFt: number, widthFt: number): Runway {
  const halfNm = lengthFt / 6076.12 / 2;
  const v = headingToVector(headingA);
  const idB = String(((Number(idA) + 18 - 1) % 36) + 1).padStart(2, '0');
  return {
    lengthFt,
    widthFt,
    ends: [
      { id: idA, heading: headingA, threshold: { x: -v.x * halfNm, y: -v.y * halfNm } },
      { id: idB, heading: (headingA + 180) % 360, threshold: { x: v.x * halfNm, y: v.y * halfNm } },
    ],
  };
}

/**
 * GUESS: a fictional rural airport, loosely modelled on a small US Class D field
 * with one paved runway, a VOR on the field and a handful of named fixes. The
 * name, identifier and layout are invented so we are free to change them.
 */
export const MILLBROOK: Airport = {
  icao: 'KMBK',
  name: 'Millbrook Regional',
  elevationFt: 620,
  runways: [runway('09', 90, 5000, 100)],
  fixes: [
    { id: 'MBK', kind: 'vor', pos: { x: 0.4, y: -0.6 } },
    { id: 'HAYLO', kind: 'fix', pos: { x: -12, y: 0 } }, // 12 NM final for 09
    { id: 'BARNS', kind: 'fix', pos: { x: 12, y: 0 } }, // 12 NM final for 27
    { id: 'CREEK', kind: 'fix', pos: { x: -8, y: 15 } },
    { id: 'ORCHD', kind: 'fix', pos: { x: 16, y: -10 } },
    { id: 'SILOE', kind: 'fix', pos: { x: -14, y: -14 } },
  ],
  classDRadiusNm: 4.4,
  classDCeilingAgl: 2500,
};
