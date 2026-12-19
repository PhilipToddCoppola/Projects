import type { Vec2 } from './geo';
import { FEET_PER_NM, headingToVector } from './geo';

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
  /** How controllers and pilots say it. Also what the voice recogniser listens for. */
  say: string[];
  /** Fixes near the edge of our airspace that traffic enters or leaves by. */
  gate?: boolean;
}

/** A point on the airport surface. Positions are in NM like everything else. */
export interface GroundNode {
  id: string;
  pos: Vec2;
  kind: 'runway' | 'hold' | 'taxiway' | 'stand';
  /** For hold-short nodes and runway nodes: which runway they belong to. */
  runway?: string;
  /** Name used when a pilot reports where they are, e.g. "Alpha 3". */
  label?: string;
}

export interface GroundEdge {
  a: string;
  b: string;
  /** Taxiway name ("A", "A3", "B"), "RWY" for the runway itself, or "RAMP". */
  name: string;
}

export interface GroundLayout {
  nodes: Record<string, GroundNode>;
  edges: GroundEdge[];
  /** Hold-short node at the threshold end of each runway end, keyed by runway end id. */
  holdFor: Record<string, string>;
  /** Taxiway exits off the runway, in order from west to east. */
  exits: { runwayNode: string; holdNode: string; clearNode: string; name: string }[];
  stands: string[];
}

export interface Airport {
  icao: string;
  name: string;
  /** What pilots call the facility on the radio. */
  radioName: string;
  elevationFt: number;
  runways: Runway[];
  fixes: Fix[];
  ground: GroundLayout;
  /** Runway end in use. GUESS: fixed at 27 until there is a wind model. */
  activeRunway: string;
  /** Class D surface area radius, NM (standard is 4.4 NM / 4 SM). */
  classDRadiusNm: number;
  /** Class D ceiling, feet AGL (standard is 2,500 AGL). */
  classDCeilingAgl: number;
}

function runway(idA: string, headingA: number, lengthFt: number, widthFt: number): Runway {
  const halfNm = lengthFt / FEET_PER_NM / 2;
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

const ft = (x: number, y: number): Vec2 => ({ x: x / FEET_PER_NM, y: y / FEET_PER_NM });

/**
 * GUESS: a small-field layout invented for the game. Runway 09/27 (5,000 ft)
 * runs east-west through the airport reference point. Taxiway Alpha is a full
 * parallel taxiway 450 ft north of the runway centreline, joined to the runway
 * by four connectors (A1 at the west end to A4 at the east end). Taxiway Bravo
 * runs north from the middle of Alpha to the ramp. Hold-short lines sit 200 ft
 * from the centreline, which is about right for small aircraft.
 */
function millbrookGround(): GroundLayout {
  const nodes: Record<string, GroundNode> = {};
  const edges: GroundEdge[] = [];
  const node = (id: string, x: number, y: number, kind: GroundNode['kind'], extra: Partial<GroundNode> = {}) => {
    nodes[id] = { id, pos: ft(x, y), kind, ...extra };
  };
  const edge = (a: string, b: string, name: string) => edges.push({ a, b, name });

  const connectors = [
    { n: 1, x: -2500 },
    { n: 2, x: -900 },
    { n: 3, x: 900 },
    { n: 4, x: 2500 },
  ];
  const exits: GroundLayout['exits'] = [];
  for (const c of connectors) {
    node(`R${c.n}`, c.x, 0, 'runway', { runway: '09/27' });
    node(`H${c.n}`, c.x, 200, 'hold', { runway: '09/27', label: `Alpha ${c.n}` });
    node(`A${c.n}`, c.x, 450, 'taxiway', { label: `Alpha ${c.n}` });
    edge(`R${c.n}`, `H${c.n}`, `A${c.n}`);
    edge(`H${c.n}`, `A${c.n}`, `A${c.n}`);
    exits.push({ runwayNode: `R${c.n}`, holdNode: `H${c.n}`, clearNode: `A${c.n}`, name: `Alpha ${c.n}` });
  }
  edge('R1', 'R2', 'RWY');
  edge('R2', 'R3', 'RWY');
  edge('R3', 'R4', 'RWY');

  node('AB', 0, 450, 'taxiway', { label: 'Alpha and Bravo' });
  edge('A1', 'A2', 'A');
  edge('A2', 'AB', 'A');
  edge('AB', 'A3', 'A');
  edge('A3', 'A4', 'A');

  node('B1', 0, 800, 'taxiway', { label: 'the ramp' });
  edge('AB', 'B1', 'B');

  // Ramp: a row of parking spots north of Bravo.
  const stands: string[] = [];
  [-450, -270, -90, 90, 270, 450].forEach((x, i) => {
    const id = `P${i + 1}`;
    node(id, x, 1050, 'stand', { label: 'the ramp' });
    edge('B1', id, 'RAMP');
    stands.push(id);
  });

  return { nodes, edges, holdFor: { '09': 'H1', '27': 'H4' }, exits, stands };
}

/**
 * GUESS: a fictional rural airport, loosely modelled on a small US Class D field
 * with one paved runway, a VOR on the field and named fixes around it. The
 * name, identifier and layout are invented so we are free to change them. Fix
 * names are ordinary words so they are easy to say and for speech recognition
 * to hear.
 */
export const MILLBROOK: Airport = {
  icao: 'KMBK',
  name: 'Millbrook Regional',
  radioName: 'Millbrook',
  elevationFt: 620,
  runways: [runway('09', 90, 5000, 100)],
  fixes: [
    { id: 'MBK', kind: 'vor', pos: { x: 0.4, y: -0.6 }, say: ['millbrook', 'mbk', 'mike bravo kilo', 'the vor', 'vor'] },
    // Approach fixes on the extended centreline.
    { id: 'WHEAT', kind: 'fix', pos: { x: -12, y: 0 }, say: ['wheat'] }, // 12 NM final for 09
    { id: 'FENCE', kind: 'fix', pos: { x: -5, y: 0 }, say: ['fence'] }, // 5 NM final for 09
    { id: 'BARNS', kind: 'fix', pos: { x: 12, y: 0 }, say: ['barns', 'barn'] }, // 12 NM final for 27
    { id: 'SILOS', kind: 'fix', pos: { x: 5, y: 0 }, say: ['silos', 'silo', 'cylos'] }, // 5 NM final for 27
    // Fixes between the field and the edge of the airspace.
    { id: 'CREEK', kind: 'fix', pos: { x: -8, y: 15 }, say: ['creek', 'crick'] },
    { id: 'ACORN', kind: 'fix', pos: { x: -7, y: -9 }, say: ['acorn'] },
    { id: 'MAPLE', kind: 'fix', pos: { x: 6, y: 10 }, say: ['maple'] },
    { id: 'OTTER', kind: 'fix', pos: { x: 8, y: -11 }, say: ['otter'] },
    // Gates: where traffic comes in and goes out.
    { id: 'PINES', kind: 'fix', pos: { x: -16, y: 20 }, say: ['pines', 'pine'], gate: true },
    { id: 'CEDAR', kind: 'fix', pos: { x: 14, y: 20 }, say: ['cedar', 'seeder', 'cedars'], gate: true },
    { id: 'HAWKS', kind: 'fix', pos: { x: 24, y: 4 }, say: ['hawks', 'hawk'], gate: true },
    { id: 'APPLE', kind: 'fix', pos: { x: 17, y: -18 }, say: ['apple', 'apples'], gate: true },
    { id: 'STONE', kind: 'fix', pos: { x: -14, y: -20 }, say: ['stone', 'stones'], gate: true },
    { id: 'RIVER', kind: 'fix', pos: { x: -24, y: -3 }, say: ['river'], gate: true },
  ],
  ground: millbrookGround(),
  activeRunway: '27',
  classDRadiusNm: 4.4,
  classDCeilingAgl: 2500,
};

export function findRunwayEnd(airport: Airport, id: string): RunwayEnd | undefined {
  for (const r of airport.runways) for (const e of r.ends) if (e.id === id) return e;
  return undefined;
}

export function findFix(airport: Airport, id: string): Fix | undefined {
  const up = id.toUpperCase();
  return airport.fixes.find((f) => f.id === up);
}

/** How a fix is said in a readback: "Cedar", or "Millbrook" for the VOR. */
export function spokenFix(fix: Fix): string {
  const w = fix.kind === 'vor' ? fix.say[0] : fix.id.toLowerCase();
  return w.charAt(0).toUpperCase() + w.slice(1);
}
