// Works out which aircraft a transmission is addressed to.

export const NATO: Record<string, string> = {
  alpha: 'A', alfa: 'A', bravo: 'B', charlie: 'C', delta: 'D', echo: 'E',
  foxtrot: 'F', fox: 'F', golf: 'G', hotel: 'H', india: 'I', juliet: 'J', juliett: 'J',
  kilo: 'K', lima: 'L', mike: 'M', november: 'N', oscar: 'O', papa: 'P',
  quebec: 'Q', romeo: 'R', sierra: 'S', tango: 'T', uniform: 'U', victor: 'V',
  whiskey: 'W', whisky: 'W', xray: 'X', yankee: 'Y', zulu: 'Z',
};

const NATO_BY_LETTER: Record<string, string> = {};
for (const [word, letter] of Object.entries(NATO)) {
  if (!NATO_BY_LETTER[letter]) NATO_BY_LETTER[letter] = word;
}
NATO_BY_LETTER.X = 'x-ray';

/**
 * Radio telephony names for airline codes. Guess: a starter list of real US
 * and international carriers; the game can extend it with registerTelephony().
 */
export const TELEPHONY: Record<string, string> = {
  united: 'UAL', american: 'AAL', delta: 'DAL', southwest: 'SWA', jetblue: 'JBU',
  alaska: 'ASA', speedbird: 'BAW', fedex: 'FDX', ups: 'UPS', skywest: 'SKW',
  brickyard: 'RPA', cactus: 'AWE', execjet: 'EJA', spirit: 'NKS', 'frontier flight': 'FFT',
  frontier: 'FFT', 'air canada': 'ACA', lufthansa: 'DLH', 'air france': 'AFR', airfrance: 'AFR',
  klm: 'KLM', virgin: 'VIR', qantas: 'QFA', emirates: 'UAE', hawaiian: 'HAL',
  envoy: 'ENY', endeavor: 'EDV', horizon: 'QXE', 'sun country': 'SCX',
};

export function registerTelephony(spoken: string, code: string): void {
  TELEPHONY[spoken.toLowerCase()] = code.toUpperCase();
}

const TELEPHONY_BY_CODE = (): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [word, code] of Object.entries(TELEPHONY)) if (!out[code]) out[code] = word;
  return out;
};

export interface CallsignMatch {
  callsign: string;
  /** How many tokens the callsign used up at the start of the transmission. */
  consumed: number;
}

function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
  }
  return dp[a.length][b.length];
}

/**
 * Builds possible callsign strings from the first tokens. Each candidate also
 * records how many tokens it used, so the rest can go to the command parser.
 */
function candidates(tokens: string[]): CallsignMatch[] {
  const out: CallsignMatch[] = [];
  const maxTokens = Math.min(tokens.length, 9);

  // Each start option: [prefix letters, tokens used]
  const starts: Array<[string, number]> = [['', 0]];
  for (const [spoken, code] of Object.entries(TELEPHONY)) {
    const words = spoken.split(' ');
    if (words.every((w, i) => tokens[i] === w)) starts.push([code, words.length]);
  }
  // Unknown airline word: try its first three letters (e.g. "sky" -> SKY302).
  if (tokens[0] && /^[a-z]{3,}$/.test(tokens[0]) && !(tokens[0] in NATO)) {
    starts.push([tokens[0].slice(0, 3).toUpperCase(), 1]);
  }

  for (const [prefix, used] of starts) {
    let cs = prefix;
    for (let i = used; i < maxTokens; i++) {
      const t = tokens[i];
      if (/^\d+$/.test(t)) cs += t;
      else if (t in NATO) cs += NATO[t];
      else if (/^[a-z]$/.test(t)) cs += t.toUpperCase();
      // Typed callsigns like "n123ab" or "ual452" arrive split as ["n","123","ab"].
      else if (/^[a-z]{2,3}$/.test(t) && i <= used + 2 && !(t in NATO)) cs += t.toUpperCase();
      else break;
      out.push({ callsign: cs, consumed: i + 1 });
    }
  }
  return out;
}

/**
 * Finds the known aircraft whose callsign best matches the start of the
 * transmission. Accepts exact matches, abbreviated callsigns (the last three or
 * more characters, if only one aircraft fits) and near misses from the
 * recognizer (edit distance 1 for long callsigns).
 */
export function matchCallsign(tokens: string[], known: string[]): CallsignMatch | null {
  const upperKnown = known.map(k => k.toUpperCase());
  const cands = candidates(tokens).sort((a, b) => b.consumed - a.consumed);

  for (const c of cands) {
    const i = upperKnown.indexOf(c.callsign);
    if (i >= 0) return { callsign: known[i], consumed: c.consumed };
  }
  for (const c of cands) {
    if (c.callsign.length < 3) continue;
    const hits = known.filter((_, i) => upperKnown[i].endsWith(c.callsign));
    if (hits.length === 1) return { callsign: hits[0], consumed: c.consumed };
  }
  for (const c of cands) {
    if (c.callsign.length < 5) continue;
    const hits = known.filter((_, i) => levenshtein(upperKnown[i], c.callsign) <= 1);
    if (hits.length === 1) return { callsign: hits[0], consumed: c.consumed };
  }
  return null;
}

/** What the pilot says for their own callsign, e.g. "November one two three alpha bravo". */
export function spokenCallsign(callsign: string): string {
  const cs = callsign.toUpperCase();
  const byCode = TELEPHONY_BY_CODE();
  const m = /^([A-Z]{3})(\d.*)$/.exec(cs);
  let words: string[] = [];
  let rest = cs;
  if (m && byCode[m[1]]) {
    words.push(byCode[m[1]].replace(/\b\w/g, ch => ch.toUpperCase()));
    rest = m[2];
  }
  const digitWords = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'niner'];
  for (const ch of rest) {
    if (/\d/.test(ch)) words.push(digitWords[Number(ch)]);
    else if (NATO_BY_LETTER[ch]) words.push(NATO_BY_LETTER[ch]);
  }
  return words.map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
}
