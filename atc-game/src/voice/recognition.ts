// Push-to-talk speech recognition on top of the Web Speech API.
// Hold the key (Space by default), speak, release: the transcript is sent
// once the browser finishes recognising.

// Minimal typings: the Web Speech API is not in TypeScript's DOM lib everywhere.
interface SpeechAlternative { transcript: string; confidence: number }
interface SpeechResult { isFinal: boolean; length: number; [i: number]: SpeechAlternative }
interface SpeechResultEvent { resultIndex: number; results: { length: number; [i: number]: SpeechResult } }
interface SpeechErrorEvent { error: string; message?: string }
interface Recognizer {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: SpeechResultEvent) => void) | null;
  onerror: ((e: SpeechErrorEvent) => void) | null;
  onend: (() => void) | null;
}
type RecognizerCtor = new () => Recognizer;

function getRecognizerCtor(): RecognizerCtor | null {
  const w = globalThis as unknown as { SpeechRecognition?: RecognizerCtor; webkitSpeechRecognition?: RecognizerCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function speechRecognitionSupported(): boolean {
  return getRecognizerCtor() !== null;
}

export type PttState = 'idle' | 'listening' | 'processing' | 'unsupported' | 'error';

export interface PushToTalkOptions {
  /** KeyboardEvent.code to hold. Default "Space". */
  key?: string;
  lang?: string;
  /** Called with the recogniser's guesses, best first, when a transmission ends. */
  onTransmission(alternatives: string[]): void;
  /** Live words while the key is held. */
  onInterim?(text: string): void;
  onState?(state: PttState, detail?: string): void;
  /** Called when the key goes down, e.g. to stop a pilot talking. */
  onKeyDown?(): void;
}

export interface PushToTalk {
  /** Start a transmission (also used by an on-screen button). */
  press(): void;
  /** End the transmission. */
  release(): void;
  destroy(): void;
}

function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT';
}

export function createPushToTalk(opts: PushToTalkOptions): PushToTalk {
  const key = opts.key ?? 'Space';
  const Ctor = getRecognizerCtor();
  const setState = (s: PttState, d?: string) => opts.onState?.(s, d);

  if (!Ctor) {
    setState('unsupported', 'This browser has no speech recognition. Use Chrome, Edge or Safari.');
    return { press() {}, release() {}, destroy() {} };
  }

  let active: Recognizer | null = null;
  let held = false;

  const press = () => {
    if (held) return;
    held = true;
    opts.onKeyDown?.();
    // A fresh recogniser per transmission avoids Chrome's "already started"
    // error when the key is tapped again before the last one has finished.
    active?.abort();
    const rec = new Ctor();
    active = rec;
    rec.lang = opts.lang ?? 'en-US';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 3;

    // Final text per result slot, with alternatives for each.
    const finals: string[][] = [];
    let interim = '';
    let failed = false;

    rec.onresult = (e) => {
      interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) {
          const alts: string[] = [];
          for (let a = 0; a < r.length; a++) alts.push(r[a].transcript.trim());
          finals[i] = alts;
        } else {
          interim += r[0].transcript;
        }
      }
      const live = [...finals.filter(Boolean).map(a => a[0]), interim].join(' ').trim();
      opts.onInterim?.(live);
    };

    rec.onerror = (e) => {
      if (e.error === 'aborted') return;
      if (e.error === 'no-speech') return; // released without saying anything
      failed = true;
      const msg = e.error === 'not-allowed' || e.error === 'service-not-allowed'
        ? 'Microphone access was blocked. Allow the microphone for this page and try again.'
        : e.error === 'network'
          ? 'Speech recognition needs an internet connection in this browser.'
          : `Speech recognition error: ${e.error}`;
      setState('error', msg);
    };

    rec.onend = () => {
      if (active !== rec) return; // superseded by a newer transmission
      active = null;
      if (failed) return;
      const slots = finals.filter(Boolean);
      // Build up to 3 whole-transmission alternatives: the best pick of every
      // slot, then swap in the 2nd/3rd guess for the last slot.
      const best = slots.map(a => a[0]);
      const alternatives: string[] = [];
      if (best.length) alternatives.push(best.join(' '));
      const last = slots[slots.length - 1];
      if (last) for (let a = 1; a < last.length; a++) alternatives.push([...best.slice(0, -1), last[a]].join(' '));
      if (!alternatives.length && interim.trim()) alternatives.push(interim.trim());
      setState('idle');
      if (alternatives.length) opts.onTransmission(alternatives);
    };

    try {
      rec.start();
      setState('listening');
    } catch (err) {
      setState('error', String(err));
    }
  };

  const release = () => {
    if (!held) return;
    held = false;
    if (active) {
      setState('processing');
      active.stop();
    }
  };

  const onDown = (e: KeyboardEvent) => {
    if (e.code !== key || isTypingTarget(e.target)) return;
    e.preventDefault();
    if (!e.repeat) press();
  };
  const onUp = (e: KeyboardEvent) => {
    if (e.code !== key) return;
    e.preventDefault();
    release();
  };
  // If the window loses focus while the key is held we never see keyup.
  const onBlur = () => release();

  window.addEventListener('keydown', onDown);
  window.addEventListener('keyup', onUp);
  window.addEventListener('blur', onBlur);
  setState('idle');

  return {
    press,
    release,
    destroy() {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', onBlur);
      active?.abort();
    },
  };
}
