// Turns what the controller said into the plain command text the game's
// parser accepts, e.g.
//   "november one two three alpha bravo turn left heading two seven zero
//    climb and maintain three thousand"
// becomes
//   "N123AB turn left heading 270, climb 3000"

import { matchCallsign } from './callsign.ts';
import { tokenizeWithNumbers } from './numbers.ts';

export interface NormalizedTransmission {
  /** The aircraft this was addressed to, or null if no known callsign matched. */
  callsign: string | null;
  /** Text for the command parser, callsign first. */
  text: string;
  /** Instructions that were recognised (without the callsign). */
  instructions: string[];
  /** Words that were not understood and were passed through unchanged. */
  leftover: string[];
}

// Words controllers add that carry no instruction.
const FILLER = new Set([
  'and', 'then', 'please', 'roger', 'uh', 'um', 'er', 'ah', 'okay', 'ok', 'now',
  'radar', 'contact', 'good', 'morning', 'afternoon', 'evening', 'day', 'to', 'the', 'thanks',
  'thank', 'you', 'expect', 'further', 'for', 'traffic', 'sir', 'over',
]);

const isNum = (t: string | undefined): t is string => t !== undefined && /^\d+(\.\d+)?$/.test(t);

function pad3(n: string): string {
  return n.padStart(3, '0').slice(-3);
}

/** A named fix and the ways it can be said, e.g. { id: 'MBK', say: ['millbrook'] }. */
export interface SpokenFix { id: string; say: string[] }

const NATO_LETTER: Record<string, string> = {
  alpha: 'A', alfa: 'A', bravo: 'B', charlie: 'C', delta: 'D', echo: 'E', foxtrot: 'F', golf: 'G',
  hotel: 'H', juliet: 'J', juliett: 'J', kilo: 'K', lima: 'L', mike: 'M', papa: 'P', quebec: 'Q',
  romeo: 'R', sierra: 'S', tango: 'T', uniform: 'U', victor: 'V', whiskey: 'W', yankee: 'Y', zulu: 'Z',
};

function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}

/**
 * Finds a fix name at the start of `words` (one to three words, since a
 * recogniser may split "Millbrook" or write "mike bravo kilo"). Exact matches
 * win; otherwise one wrong letter is forgiven for names of five letters or more.
 */
export function matchFix(words: string[], fixes: SpokenFix[]): { id: string; consumed: number } | null {
  let fuzzy: { id: string; consumed: number } | null = null;
  for (let n = Math.min(3, words.length); n >= 1; n--) {
    const said = words.slice(0, n).join(' ');
    const squashed = said.replace(/[^a-z0-9]/g, '');
    for (const f of fixes) {
      const names = [f.id.toLowerCase(), ...f.say];
      for (const name of names) {
        const flat = name.replace(/[^a-z0-9]/g, '');
        if (flat === squashed) return { id: f.id, consumed: n };
        if (!fuzzy && n === 1 && flat.length >= 5 && editDistance(flat, squashed) <= 1) fuzzy = { id: f.id, consumed: n };
      }
    }
  }
  return fuzzy;
}

const pad2 = (n: string) => String(Number(n)).padStart(2, '0');

export function normalizeSpoken(text: string, knownCallsigns: string[], fixes: SpokenFix[] = []): NormalizedTransmission {
  const tokens = tokenizeWithNumbers(text);
  const match = matchCallsign(tokens, knownCallsigns);
  const rest = match ? tokens.slice(match.consumed) : tokens;

  const instructions: string[] = [];
  const leftover: string[] = [];
  let i = 0;
  const at = (k: number) => rest[i + k];

  // Reads an altitude starting at rest[i]: "3000", "flight level 350", "fl 350".
  const readAltitude = (): string | null => {
    while (at(0) === 'to' || at(0) === 'and' || at(0) === 'maintain') i++;
    if ((at(0) === 'flight' && at(1) === 'level') && isNum(at(2))) {
      const v = String(Number(at(2)) * 100);
      i += 3;
      return v;
    }
    if (at(0) === 'fl' && isNum(at(1))) {
      const v = String(Number(at(1)) * 100);
      i += 2;
      return v;
    }
    if (isNum(at(0))) {
      const v = at(0);
      i += 1;
      if (at(0) === 'feet') i++;
      return v;
    }
    return null;
  };

  const readSpeed = (): string | null => {
    while (at(0) === 'to' || at(0) === 'speed') i++;
    if (isNum(at(0))) {
      const v = at(0);
      i += 1;
      if (at(0) === 'knots' || at(0) === 'knot') i++;
      return v;
    }
    return null;
  };

  // Reads "runway 27" at rest[i], returning "27".
  const readRunway = (): string | null => {
    if (at(0) === 'runway' && isNum(at(1)) && Number(at(1)) >= 1 && Number(at(1)) <= 36) {
      const v = pad2(at(1));
      i += 2;
      if (at(0) === 'left' || at(0) === 'right' || at(0) === 'center') i++;
      return v;
    }
    return null;
  };
  // "runway 27" said ahead of the clearance: "runway 27, cleared to land".
  let pendingRunway: string | null = null;
  const runwayFor = (): string => {
    const skip = new Set(['approach', 'the', 'visual', 'ils', 'straight', 'in', 'rnav', 'gps', 'and', 'to']);
    let j = 0;
    while (skip.has(at(j)) && j < 4) j++;
    if (at(j) === 'runway' && isNum(at(j + 1))) {
      i += j;
      const r = readRunway();
      if (r) return ` ${r}`;
    }
    const r = pendingRunway;
    pendingRunway = null;
    return r ? ` ${r}` : '';
  };

  while (i < rest.length) {
    const t = rest[i];

    if (t === 'runway' && isNum(at(1))) {
      pendingRunway = readRunway();
      continue;
    }

    if (t === 'proceed' || (t === 'cleared' && at(1) === 'direct')) { i++; continue; }
    if (t === 'direct') {
      i++;
      if (at(0) === 'to') i++;
      const m = matchFix(rest.slice(i), fixes);
      if (m) {
        instructions.push(`direct ${m.id}`);
        i += m.consumed;
        continue;
      }
      leftover.push('direct');
      continue;
    }

    if (t === 'cleared' || t === 'clear') {
      if ((at(1) === 'for' || at(1) === '4') && (at(2) === 'takeoff' || (at(2) === 'take' && at(3) === 'off'))) {
        i += at(2) === 'take' ? 4 : 3;
        instructions.push(`takeoff${runwayFor()}`);
        continue;
      }
      if ((at(1) === 'to' || at(1) === '2') && at(2) === 'land') {
        i += 3;
        instructions.push(`land${runwayFor()}`);
        continue;
      }
      if (['visual', 'ils', 'straight', 'approach', 'rnav', 'gps'].includes(at(1) ?? '')) {
        i++;
        while (['visual', 'ils', 'straight', 'in', 'rnav', 'gps', 'approach', 'the'].includes(at(0) ?? '')) i++;
        instructions.push(`approach${runwayFor()}`);
        if (at(0) === 'approach') i++;
        continue;
      }
      if (at(1) === 'runway' || at(1) === 'for' || at(1) === 'to') { i++; continue; }
    }

    if (t === 'line' && at(1) === 'up') {
      i += 2;
      if (at(0) === 'and') i++;
      if (at(0) === 'wait') i++;
      instructions.push(`lineup${runwayFor()}`);
      continue;
    }

    if (t === 'go' && at(1) === 'around') {
      i += 2;
      instructions.push('goaround');
      continue;
    }

    if (t === 'hold' && at(1) === 'position') {
      i += 2;
      instructions.push('hold position');
      continue;
    }
    if (t === 'hold' && at(1) === 'short') {
      // Pilots hold short at the end of every taxi route anyway.
      i += 2;
      readRunway();
      continue;
    }
    if (t === 'continue' && at(1) === 'taxi') {
      i += 2;
      instructions.push('continue taxi');
      continue;
    }

    if (t === 'taxi') {
      i++;
      while (at(0) === 'to' || at(0) === 'the' || at(0) === '2') i++;
      let dest: string | null = null;
      if (at(0) === 'runway') dest = readRunway();
      else if (at(0) === 'ramp' || at(0) === 'parking' || at(0) === 'apron') { dest = 'ramp'; i++; }
      if (!dest && pendingRunway) { dest = pendingRunway; pendingRunway = null; }
      if (!dest) { leftover.push('taxi'); continue; }
      const via: string[] = [];
      if (at(0) === 'via') {
        i++;
        while (i < rest.length) {
          if (at(0) === 'and') { i++; continue; }
          const letter = NATO_LETTER[at(0) ?? ''] ?? (/^[a-z]$/.test(at(0) ?? '') ? at(0)!.toUpperCase() : null);
          if (!letter) break;
          i++;
          // "alpha three" -> A3
          if (isNum(at(0)) && at(0)!.length === 1) { via.push(`${letter}${at(0)}`); i++; }
          else via.push(letter);
        }
      }
      instructions.push(`taxi ${dest === 'ramp' ? 'ramp' : `runway ${dest}`}${via.length ? ` via ${via.join(' ')}` : ''}`);
      continue;
    }

    if (t === 'climb' || t === 'descend') {
      i++;
      const alt = readAltitude();
      if (alt) { instructions.push(`${t} ${alt}`); continue; }
      leftover.push(t);
      continue;
    }

    if (t === 'maintain') {
      // "maintain 180 knots" is a speed; "maintain 3000" an altitude.
      if (isNum(at(1)) && (at(2) === 'knots' || at(2) === 'knot')) {
        i++;
        instructions.push(`speed ${readSpeed()}`);
        continue;
      }
      i++;
      const alt = readAltitude();
      if (alt) { instructions.push(`maintain ${alt}`); continue; }
      leftover.push(t);
      continue;
    }

    if (t === 'turn' || ((t === 'left' || t === 'right') && (at(1) === 'heading' || isNum(at(1))))) {
      if (t === 'turn') i++;
      const dir = at(0);
      if (dir === 'left' || dir === 'right') {
        i++;
        if (at(0) === 'heading') i++;
        if (isNum(at(0))) {
          instructions.push(`turn ${dir} heading ${pad3(at(0))}`);
          i++;
          continue;
        }
      }
      leftover.push(t);
      continue;
    }

    if (t === 'fly' && at(1) === 'heading' && isNum(at(2))) {
      instructions.push(`heading ${pad3(at(2))}`);
      i += 3;
      continue;
    }
    if (t === 'heading' && isNum(at(1))) {
      instructions.push(`heading ${pad3(at(1))}`);
      i += 2;
      continue;
    }

    if (t === 'reduce' || t === 'increase' || t === 'slow' || t === 'speed') {
      const verb = t === 'slow' ? 'reduce' : t;
      i++;
      if (at(0) === 'down') i++;
      const spd = readSpeed();
      if (spd) {
        instructions.push(verb === 'speed' ? `speed ${spd}` : `${verb} speed ${spd}`);
        continue;
      }
      leftover.push(t);
      continue;
    }

    if (isNum(t) && (at(1) === 'knots' || at(1) === 'knot')) {
      instructions.push(`speed ${t}`);
      i += 2;
      continue;
    }

    if (!FILLER.has(t)) leftover.push(t);
    i++;
  }

  const body = [instructions.join(', '), leftover.join(' ')].filter(Boolean).join(' ');
  return {
    callsign: match ? match.callsign : null,
    text: match ? `${match.callsign} ${body}`.trim() : body,
    instructions,
    leftover,
  };
}
