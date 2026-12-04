import type { Rng } from './rng';

const PHONETIC: Record<string, string> = {
  A: 'Alpha', B: 'Bravo', C: 'Charlie', D: 'Delta', E: 'Echo', F: 'Foxtrot', G: 'Golf',
  H: 'Hotel', I: 'India', J: 'Juliett', K: 'Kilo', L: 'Lima', M: 'Mike', N: 'November',
  O: 'Oscar', P: 'Papa', Q: 'Quebec', R: 'Romeo', S: 'Sierra', T: 'Tango', U: 'Uniform',
  V: 'Victor', W: 'Whiskey', X: 'X-ray', Y: 'Yankee', Z: 'Zulu',
};
const DIGIT_WORDS = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Niner'];

export function spellOut(s: string): string {
  return s
    .toUpperCase()
    .split('')
    .map((c) => (/\d/.test(c) ? DIGIT_WORDS[Number(c)] : PHONETIC[c] ?? c))
    .join(' ');
}

/** GUESS: invented airline so we don't borrow a real carrier's callsign. */
export const AIRLINES = [{ code: 'SKY', telephony: 'Skyline' }];

export function generalAviationCallsign(rng: Rng): { callsign: string; spoken: string } {
  const letters = 'ABCDEFGHJKLMNPRSTUVWXYZ'; // US N-numbers skip I and O
  const n = `${rng.int(1, 9)}${rng.int(0, 9)}${rng.int(0, 9)}${rng.int(0, 9)}${letters[rng.int(0, letters.length - 1)]}`;
  const callsign = `N${n}`;
  return { callsign, spoken: spellOut(callsign) };
}

export function airlineCallsign(rng: Rng): { callsign: string; spoken: string } {
  const airline = rng.pick(AIRLINES);
  const num = String(rng.int(100, 999));
  return {
    callsign: `${airline.code}${num}`,
    spoken: `${airline.telephony} ${num.split('').map((d) => DIGIT_WORDS[Number(d)]).join(' ')}`,
  };
}
