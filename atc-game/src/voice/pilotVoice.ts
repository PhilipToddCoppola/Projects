// Pilot readbacks with the browser's speech synthesis. Each aircraft keeps
// the same voice, pitch and pace so you can tell them apart on frequency.
// Like a real radio there is one frequency: pilots wait while you are
// transmitting, then answer one at a time.

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

let voices: SpeechSynthesisVoice[] = [];
function loadVoices() {
  voices = speechSynthesis.getVoices().filter(v => v.lang.toLowerCase().startsWith('en'));
}

export function speechSynthesisSupported(): boolean {
  return typeof globalThis.speechSynthesis !== 'undefined';
}

if (speechSynthesisSupported()) {
  loadVoices();
  // Chrome fills the voice list asynchronously.
  speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
}

/**
 * The claude.ai artifact `tts` capability. When present it is used instead of
 * the browser's speech synthesis, which may be silent inside the sandbox.
 */
export interface TtsApi {
  speak(text: string, opts?: { voice?: string; rate?: number; language?: string }): Promise<void>;
  stop(): void;
}
let tts: TtsApi | null = null;
const TTS_VOICES = ['buttery', 'airy', 'glassy', 'rounded'];

export function usePilotTts(api: TtsApi): void {
  tts = api;
}

interface Transmission {
  callsign: string;
  text: string;
  onStart?(): void;
  onEnd?(): void;
}

const queue: Transmission[] = [];
let speaking: Transmission | null = null;
let micKeyed = false;
let timer: ReturnType<typeof setTimeout> | null = null;

function pump() {
  if (micKeyed || speaking || timer || !queue.length) return;
  const next = queue[0];
  const h = hash(next.callsign);
  // Guess: 0.5 to 1.1 s before a pilot keys up feels natural.
  timer = setTimeout(() => {
    timer = null;
    if (micKeyed || speaking) return;
    queue.shift();
    speaking = next;
    if (tts) {
      let ttsDone = false;
      const end = () => {
        if (ttsDone) return;
        ttsDone = true;
        if (speaking === next) speaking = null;
        next.onEnd?.();
        pump();
      };
      next.onStart?.();
      tts.speak(next.text, {
        voice: TTS_VOICES[h % TTS_VOICES.length],
        rate: 1.1 + ((h >>> 16) % 20) / 100,
        language: 'en',
      }).then(end, end);
      return;
    }
    const u = new SpeechSynthesisUtterance(next.text);
    if (voices.length) u.voice = voices[h % voices.length];
    u.lang = u.voice?.lang ?? 'en-US';
    u.pitch = 0.8 + ((h >>> 8) % 40) / 100;  // 0.80 to 1.19
    u.rate = 1.05 + ((h >>> 16) % 25) / 100; // pilots talk quickly: 1.05 to 1.29
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      if (speaking === next) speaking = null;
      next.onEnd?.();
      pump();
    };
    u.onstart = () => next.onStart?.();
    u.onend = finish;
    u.onerror = finish;
    speechSynthesis.speak(u);
  }, 500 + (h % 600));
}

/** Queues a pilot transmission in that aircraft's voice. */
export function speakAsPilot(callsign: string, text: string, handlers: { onStart?(): void; onEnd?(): void } = {}): void {
  if (!tts && !speechSynthesisSupported()) { handlers.onEnd?.(); return; }
  queue.push({ callsign, text, ...handlers });
  pump();
}

/**
 * Call when you key the mic. A pilot who is mid-sentence is cut off and will
 * repeat their call after you release; nobody starts talking while you hold.
 */
export function micKeyDown(): void {
  micKeyed = true;
  if (timer) { clearTimeout(timer); timer = null; }
  if (speaking) {
    const cut = speaking;
    speaking = null;
    queue.unshift({ ...cut, onStart: undefined }); // they say it again
    if (tts) tts.stop();
    else if (speechSynthesisSupported()) speechSynthesis.cancel();
  }
}

export function micKeyUp(): void {
  micKeyed = false;
  pump();
}
