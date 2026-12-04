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

export function normalizeSpoken(text: string, knownCallsigns: string[]): NormalizedTransmission {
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

  while (i < rest.length) {
    const t = rest[i];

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
