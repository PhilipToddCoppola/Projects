// Turns spoken numbers ("two seven zero", "three thousand five hundred",
// "niner", "flight level three five zero") into digit tokens.

const DIGIT_WORDS: Record<string, string> = {
  zero: '0', oh: '0', o: '0',
  one: '1', won: '1',
  two: '2', to: '2', too: '2',
  three: '3', tree: '3',
  four: '4', for: '4', fower: '4',
  five: '5', fife: '5',
  six: '6',
  seven: '7',
  eight: '8', ait: '8',
  nine: '9', niner: '9',
};

// "to", "too", "for", "oh" and "o" are also ordinary words. They only count as
// digits when they sit next to another number token.
const AMBIGUOUS_DIGITS = new Set(['to', 'too', 'for', 'oh', 'o', 'won']);

const TEENS: Record<string, number> = {
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};

const TENS: Record<string, number> = {
  twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60,
  seventy: 70, eighty: 80, ninety: 90,
};

function isPlainNumberToken(t: string): boolean {
  return t in DIGIT_WORDS && !AMBIGUOUS_DIGITS.has(t)
    || t in TEENS || t in TENS || /^\d+$/.test(t);
}

function isNumberToken(t: string, prev: string | undefined, next: string | undefined): boolean {
  if (t === 'hundred' || t === 'thousand') return prev !== undefined && isPlainNumberToken(prev);
  if (t === 'point' || t === 'decimal') {
    return prev !== undefined && isPlainNumberToken(prev) && next !== undefined && isPlainNumberToken(next);
  }
  if (AMBIGUOUS_DIGITS.has(t)) {
    // Only inside a run: "two seven oh" yes, "descend to 3000" and "3000 for traffic" no.
    return prev !== undefined && isPlainNumberToken(prev)
      && (next === undefined || isPlainNumberToken(next) || next in DIGIT_WORDS);
  }
  return isPlainNumberToken(t);
}

/** Evaluates one run of number tokens, e.g. ["3", "thousand", "5", "hundred"]. */
function evaluateRun(run: string[]): string {
  if (run.includes('point') || run.includes('decimal')) {
    const i = run.findIndex(t => t === 'point' || t === 'decimal');
    return `${evaluateRun(run.slice(0, i))}.${evaluateRun(run.slice(i + 1))}`;
  }
  let total = 0;
  let cur = '';
  let lastWasTens = false;
  let usedMultiplier = false;
  for (const t of run) {
    if (t === 'thousand' || t === 'hundred') {
      const mult = t === 'thousand' ? 1000 : 100;
      // "one zero thousand" -> 10,000; "three thousand" -> 3,000
      total += Number(cur || '1') * mult;
      cur = '';
      usedMultiplier = true;
      lastWasTens = false;
      continue;
    }
    let digits: string;
    if (t in DIGIT_WORDS) digits = DIGIT_WORDS[t];
    else if (t in TEENS) digits = String(TEENS[t]);
    else if (t in TENS) digits = String(TENS[t]);
    else digits = t;

    if (lastWasTens && digits.length === 1 && digits !== '0') {
      // "twenty five" -> 25
      cur = cur.slice(0, -1) + digits;
      lastWasTens = false;
    } else {
      cur += digits;
      lastWasTens = t in TENS;
    }
  }
  if (!usedMultiplier) return cur; // keep leading zeros: heading 090, squawk 0412
  return String(total + Number(cur || '0'));
}

/**
 * Lowercases, strips punctuation, and collapses every run of number words or
 * digits into a single digit token. "Turn left heading two seven zero" becomes
 * ["turn", "left", "heading", "270"].
 */
export function tokenizeWithNumbers(text: string): string[] {
  const raw = text
    .toLowerCase()
    .replace(/\bx[\s-]ray\b/g, 'xray')
    .replace(/(\d),(\d{3})/g, '$1$2')       // 3,000 -> 3000
    .replace(/(\d)\.(\d)/g, '$1 point $2')   // 124.35 -> 124 point 35
    .replace(/(\d)-(\d)/g, '$1 $2')
    .replace(/([a-z])(\d)/g, '$1 $2')        // fl350 -> fl 350 (callsigns are re-joined later)
    .replace(/(\d)([a-z])/g, '$1 $2')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  const out: string[] = [];
  let run: string[] = [];
  const flush = () => {
    if (run.length) out.push(evaluateRun(run));
    run = [];
  };
  for (let i = 0; i < raw.length; i++) {
    const t = raw[i];
    const prev = run.length ? run[run.length - 1] : undefined;
    if (isNumberToken(t, prev, raw[i + 1])) {
      // Two separate numbers said back to back ("heading 270 3000") rarely happen
      // in spoken ATC, so we merge everything in a run.
      run.push(t);
    } else {
      flush();
      out.push(t);
    }
  }
  flush();
  return out;
}
