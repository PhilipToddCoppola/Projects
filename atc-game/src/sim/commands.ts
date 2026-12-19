/**
 * Controller instructions as data, plus a text parser and pilot readbacks.
 * Text input is the normalized form shared with the voice module:
 *   "N123AB turn left heading 270, climb and maintain 3000, speed 120"
 *   "N123AB L270 A3000 S120"
 */

export type Command =
  | { kind: 'heading'; heading: number; turn?: 'left' | 'right' }
  | { kind: 'altitude'; altitude: number }
  | { kind: 'speed'; speed: number }
  | { kind: 'direct'; fix: string }
  | { kind: 'approach'; runway?: string }
  | { kind: 'land'; runway?: string }
  | { kind: 'takeoff'; runway?: string }
  | { kind: 'lineup'; runway?: string }
  | { kind: 'taxi'; dest: string; via: string[] }
  | { kind: 'holdPosition' }
  | { kind: 'continueTaxi' }
  | { kind: 'goAround' };

type RunwayCommand = Extract<Command, { runway?: string }>;

/** "9" -> "09", "27" -> "27". */
export function runwayId(s: string | undefined): string | undefined {
  if (!s || !/^\d{1,2}$/.test(s)) return undefined;
  const n = Number(s);
  if (n < 1 || n > 36) return undefined;
  return String(n).padStart(2, '0');
}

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
  const filler = new Set(['and', 'then', 'please', 'to', 'at', 'feet', 'knots', 'degrees', 'for', 'cleared', 'proceed', 'the', 'visual', 'ils', 'straight', 'in']);
  // "runway 27" said before the verb ("runway 27, cleared to land") or after it.
  let pendingRunway: string | undefined;
  const readRunwayAfter = (): string | undefined => {
    if (peek() === 'runway') next();
    if (runwayId(peek())) return runwayId(next());
    return undefined;
  };
  const pushRunwayCommand = (kind: RunwayCommand['kind']) => {
    const runway = readRunwayAfter() ?? pendingRunway;
    pendingRunway = undefined;
    commands.push(runway ? { kind, runway } : { kind });
  };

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

    if (t === 'runway') {
      const rw = runwayId(next());
      if (!rw) return { ok: false, error: 'Expected a runway number' };
      const last = commands[commands.length - 1];
      if (last && ['approach', 'land', 'takeoff', 'lineup'].includes(last.kind) && !(last as RunwayCommand).runway) {
        (last as RunwayCommand).runway = rw;
      } else {
        pendingRunway = rw;
      }
      continue;
    }

    if (t === 'direct') {
      const fix = next();
      if (!fix) return { ok: false, error: 'Expected a fix after "direct"' };
      commands.push({ kind: 'direct', fix: fix.toUpperCase() });
      continue;
    }

    if (t === 'approach') { pushRunwayCommand('approach'); continue; }
    if (t === 'land') { pushRunwayCommand('land'); continue; }
    if (t === 'takeoff') { pushRunwayCommand('takeoff'); continue; }
    if (t === 'lineup') { pushRunwayCommand('lineup'); continue; }
    if (t === 'line' && peek() === 'up') {
      next();
      while (peek() === 'and' || peek() === 'wait') next();
      pushRunwayCommand('lineup');
      continue;
    }
    if (t === 'goaround' || (t === 'go' && peek() === 'around')) {
      if (t === 'go') next();
      commands.push({ kind: 'goAround' });
      continue;
    }
    if (t === 'hold' && peek() === 'position') {
      next();
      commands.push({ kind: 'holdPosition' });
      continue;
    }
    if (t === 'hold' && peek() === 'short') {
      // Pilots always hold short of the runway at the end of a taxi route.
      next();
      if (peek() === 'runway') { next(); next(); }
      continue;
    }
    if (t === 'continue') {
      if (peek() === 'taxi') next();
      commands.push({ kind: 'continueTaxi' });
      continue;
    }

    if (t === 'taxi') {
      while (peek() && filler.has(peek())) next();
      let dest: string | undefined;
      if (peek() === 'runway') {
        next();
        dest = runwayId(next());
      } else if (peek() === 'ramp' || peek() === 'parking') {
        next();
        dest = 'RAMP';
      } else if (runwayId(peek())) {
        dest = runwayId(next());
      }
      if (!dest) return { ok: false, error: 'Expected "taxi to runway N" or "taxi to the ramp"' };
      const via: string[] = [];
      if (peek() === 'via') {
        next();
        for (;;) {
          const w = peek();
          if (!w) break;
          if (w === 'and') { next(); continue; }
          const word = Object.entries(PHONETIC).find(([, name]) => name.toLowerCase() === w);
          if (/^[a-z]\d?$/.test(w)) via.push(next().toUpperCase());
          else if (word) {
            next();
            via.push(/^\d$/.test(peek() ?? '') ? `${word[0]}${next()}` : word[0]);
          } else break;
        }
      }
      commands.push({ kind: 'taxi', dest, via });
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

const PHONETIC: Record<string, string> = {
  A: 'Alpha', B: 'Bravo', C: 'Charlie', D: 'Delta', E: 'Echo', F: 'Foxtrot', G: 'Golf', H: 'Hotel',
  J: 'Juliett', K: 'Kilo', L: 'Lima', M: 'Mike', N: 'November', P: 'Papa', Q: 'Quebec', R: 'Romeo',
  S: 'Sierra', T: 'Tango', U: 'Uniform', V: 'Victor', W: 'Whiskey', X: 'X-ray', Y: 'Yankee', Z: 'Zulu',
};

/** "A3" -> "Alpha three". */
export function spokenTaxiway(name: string): string {
  const letter = PHONETIC[name[0]] ?? name[0];
  return name.length > 1 ? `${letter} ${digits(Number(name.slice(1)))}` : letter;
}

export function spokenRunway(id: string): string {
  return `runway ${digits(Number(id), 2)}`;
}

export interface ReadbackContext {
  /** Spoken name of a fix, e.g. "Cedar". */
  fixName?(id: string): string;
  /** Runway the pilot ended up using when the controller didn't say. */
  runway?: string;
}

export function describeCommand(c: Command, currentAltitude?: number, ctx: ReadbackContext = {}): string {
  const rwy = (r?: string) => {
    const id = r ?? ctx.runway;
    return id ? spokenRunway(id) : 'runway';
  };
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
    case 'direct':
      return `proceed direct ${ctx.fixName ? ctx.fixName(c.fix) : c.fix}`;
    case 'approach':
      return `cleared visual approach ${rwy(c.runway)}`;
    case 'land':
      return `${rwy(c.runway)}, cleared to land`;
    case 'takeoff':
      return `${rwy(c.runway)}, cleared for takeoff`;
    case 'lineup':
      return `${rwy(c.runway)}, line up and wait`;
    case 'taxi': {
      const via = c.via.length ? ` via ${c.via.map(spokenTaxiway).join(', ')}` : '';
      return c.dest === 'RAMP' ? `taxi to the ramp${via}` : `${spokenRunway(c.dest)}, taxi${via}, hold short`;
    }
    case 'holdPosition':
      return 'holding position';
    case 'continueTaxi':
      return 'continue taxi';
    case 'goAround':
      return 'going around';
  }
}

/** Pilot readback, e.g. "Turn left heading two seven zero, climb and maintain three thousand, November One Two Three". */
export function formatReadback(spokenCallsign: string, commands: Command[], currentAltitude?: number, ctx: ReadbackContext = {}): string {
  const body = commands.map((c) => describeCommand(c, currentAltitude, ctx)).join(', ');
  const text = `${body}, ${spokenCallsign}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}
