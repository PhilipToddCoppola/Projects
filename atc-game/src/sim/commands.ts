/**
 * Controller instructions as data, plus a text parser and pilot readbacks.
 * Text input is the normalized form shared with the voice module:
 *   "N123AB turn left heading 270, climb and maintain 3000, speed 120"
 *   "N123AB L270 A3000 S120"
 */

export type Command =
  | { kind: 'heading'; heading: number; turn?: 'left' | 'right' }
  | { kind: 'altitude'; altitude: number }
  | { kind: 'speed'; speed: number };

export type ParseResult =
  | { ok: true; callsign: string; commands: Command[] }
  | { ok: false; error: string };

function parseHeading(s: string | undefined): number | undefined {
  if (!s || !/^\d{1,3}$/.test(s)) return undefined;
  const h = Number(s);
  if (h < 1 || h > 360) return undefined;
  return h;
}

function parseNumber(s: string | undefined): number | undefined {
  if (!s) return undefined;
  const clean = s.replace(/,/g, '');
  if (!/^\d+$/.test(clean)) return undefined;
  return Number(clean);
}

/** Altitudes under 1000 are read as hundreds of feet ("A30" = 3,000), like a scope keyboard. */
function parseAltitude(s: string | undefined): number | undefined {
  const n = parseNumber(s);
  if (n === undefined || n === 0) return undefined;
  return n < 1000 ? n * 100 : n;
}

export function parseCommand(text: string): ParseResult {
  const tokens = text
    .toLowerCase()
    .replace(/(\d),(\d{3})/g, '$1$2')
    .replace(/[,.;]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return { ok: false, error: 'Empty command' };

  const callsign = tokens.shift()!.toUpperCase();
  const commands: Command[] = [];
  const filler = new Set(['and', 'then', 'please', 'to', 'at', 'feet', 'knots', 'degrees']);

  let i = 0;
  const next = () => tokens[i++];
  const peek = () => tokens[i];

  while (i < tokens.length) {
    const t = next();
    if (filler.has(t)) continue;

    // Shorthand: H270 / L270 / R090 / A3000 / S120
    const short = /^([hlras])(\d+)$/.exec(t);
    if (short) {
      const [, k, num] = short;
      if (k === 'a') {
        const altitude = parseAltitude(num);
        if (altitude === undefined) return { ok: false, error: `Bad altitude "${t}"` };
        commands.push({ kind: 'altitude', altitude });
      } else if (k === 's') {
        const speed = parseNumber(num);
        if (speed === undefined) return { ok: false, error: `Bad speed "${t}"` };
        commands.push({ kind: 'speed', speed });
      } else {
        const heading = parseHeading(num);
        if (heading === undefined) return { ok: false, error: `Bad heading "${t}"` };
        const turn = k === 'l' ? 'left' : k === 'r' ? 'right' : undefined;
        commands.push(turn ? { kind: 'heading', heading, turn } : { kind: 'heading', heading });
      }
      continue;
    }

    if (t === 'turn') {
      let turn: 'left' | 'right' | undefined;
      if (peek() === 'left' || peek() === 'right') turn = next() as 'left' | 'right';
      while (peek() && filler.has(peek())) next();
      if (peek() === 'heading') next();
      const heading = parseHeading(next());
      if (heading === undefined) return { ok: false, error: 'Expected a heading after "turn"' };
      commands.push(turn ? { kind: 'heading', heading, turn } : { kind: 'heading', heading });
      continue;
    }

    if (t === 'fly' || t === 'heading') {
      if (t === 'fly' && peek() === 'heading') next();
      const heading = parseHeading(next());
      if (heading === undefined) return { ok: false, error: 'Expected a heading' };
      commands.push({ kind: 'heading', heading });
      continue;
    }

    if (t === 'climb' || t === 'descend' || t === 'maintain') {
      while (peek() && (filler.has(peek()) || peek() === 'maintain')) next();
      const altitude = parseAltitude(next());
      if (altitude === undefined) return { ok: false, error: `Expected an altitude after "${t}"` };
      commands.push({ kind: 'altitude', altitude });
      continue;
    }

    if (t === 'speed' || t === 'reduce' || t === 'increase' || t === 'slow') {
      while (peek() && (filler.has(peek()) || peek() === 'speed')) next();
      const speed = parseNumber(next());
      if (speed === undefined) return { ok: false, error: 'Expected a speed' };
      commands.push({ kind: 'speed', speed });
      continue;
    }

    return { ok: false, error: `Didn't understand "${t}"` };
  }

  if (commands.length === 0) return { ok: false, error: `No instruction for ${callsign}` };
  return { ok: true, callsign, commands };
}

const DIGITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'niner'];

function digits(n: number, pad = 0): string {
  return String(n)
    .padStart(pad, '0')
    .split('')
    .map((d) => DIGITS[Number(d)])
    .join(' ');
}

/** "3000" -> "three thousand", "4500" -> "four thousand five hundred", "11000" -> "one one thousand". */
export function spokenAltitude(feet: number): string {
  const thousands = Math.floor(feet / 1000);
  const hundreds = Math.round((feet % 1000) / 100);
  const parts: string[] = [];
  if (thousands > 0) parts.push(`${digits(thousands)} thousand`);
  if (hundreds > 0) parts.push(`${digits(hundreds)} hundred`);
  return parts.join(' ') || 'zero';
}

export function describeCommand(c: Command, currentAltitude?: number): string {
  switch (c.kind) {
    case 'heading': {
      const turn = c.turn ? `turn ${c.turn} heading` : 'fly heading';
      return `${turn} ${digits(c.heading, 3)}`;
    }
    case 'altitude': {
      const verb =
        currentAltitude === undefined || Math.abs(currentAltitude - c.altitude) < 50
          ? 'maintain'
          : currentAltitude < c.altitude
            ? 'climb and maintain'
            : 'descend and maintain';
      return `${verb} ${spokenAltitude(c.altitude)}`;
    }
    case 'speed':
      return `speed ${digits(c.speed)}`;
  }
}

/** Pilot readback, e.g. "Turn left heading two seven zero, climb and maintain three thousand, November One Two Three". */
export function formatReadback(spokenCallsign: string, commands: Command[], currentAltitude?: number): string {
  const body = commands.map((c) => describeCommand(c, currentAltitude)).join(', ');
  const text = `${body}, ${spokenCallsign}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}
