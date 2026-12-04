/**
 * When the game runs as a claude.ai Artifact, the browser's microphone and
 * speech APIs are sandboxed. The host offers its own instead: `dictation`
 * (speech to text) and `tts` (Claude voices). This module installs small
 * stand-ins for `SpeechRecognition` and `speechSynthesis` backed by those, so
 * the voice module works unchanged. Outside claude.ai it does nothing.
 *
 * Import it first in main.ts, before anything from ./voice.
 */

interface DictationApi {
  start(opts?: { language?: string }): Promise<void>;
  stop(): Promise<void>;
  onPartial(fn: (e: { text: string }) => void): () => void;
  onFinal(fn: (e: { text: string }) => void): () => void;
}
interface TtsApi {
  speak(text: string, opts?: { voice?: string; rate?: number }): Promise<void>;
  stop(): Promise<void>;
}
interface ClaudeHost {
  use(name: string): Promise<unknown>;
}

const host = (globalThis as unknown as { claude?: ClaudeHost }).claude;

if (host && typeof host.use === 'function') {
  let dictation: DictationApi | null = null;
  let tts: TtsApi | null = null;
  host.use('dictation').then((d) => (dictation = d as DictationApi | null)).catch(() => {});
  host.use('tts').then((t) => (tts = t as TtsApi | null)).catch(() => {});

  type Alt = { transcript: string; confidence: number };
  type Result = { isFinal: boolean; length: number; 0: Alt };
  const result = (text: string, isFinal: boolean): Result => ({ isFinal, length: 1, 0: { transcript: text, confidence: 1 } });

  /** Just enough of the Web Speech recogniser for src/voice/recognition.ts. */
  class HostRecognizer {
    lang = 'en-US';
    continuous = true;
    interimResults = true;
    maxAlternatives = 1;
    onresult: ((e: { resultIndex: number; results: Result[] }) => void) | null = null;
    onerror: ((e: { error: string; message?: string }) => void) | null = null;
    onend: (() => void) | null = null;
    private finals: string[] = [];
    private unsubs: (() => void)[] = [];
    private ended = false;

    start(): void {
      const d = dictation;
      if (!d) {
        queueMicrotask(() => {
          this.onerror?.({ error: 'dictation-unavailable (voice needs Chrome or Edge, or the Claude desktop app)' });
          this.finish();
        });
        return;
      }
      const emit = (interim: string) => {
        const results = this.finals.map((t) => result(t, true));
        if (interim) results.push(result(interim, false));
        this.onresult?.({ resultIndex: 0, results });
      };
      this.unsubs.push(
        d.onPartial(({ text }) => !this.ended && emit(text)),
        d.onFinal(({ text }) => {
          if (this.ended || !text.trim()) return;
          this.finals.push(text.trim());
          emit('');
        }),
      );
      // Must be called synchronously from the key press / click.
      d.start().catch((err: { code?: string }) => {
        if (this.ended) return;
        const code = err?.code ?? 'upstream_error';
        if (code !== 'stopped') this.onerror?.({ error: code === 'not_granted' ? 'not-allowed' : code });
        this.finish();
      });
    }

    stop(): void {
      const d = dictation;
      if (!d) return this.finish();
      d.stop().finally(() => this.finish());
    }

    abort(): void {
      this.onerror?.({ error: 'aborted' });
      this.finish();
      dictation?.stop().catch(() => {});
    }

    private finish(): void {
      if (this.ended) return;
      this.ended = true;
      for (const u of this.unsubs) u();
      this.unsubs = [];
      this.onend?.();
    }
  }

  const g = globalThis as unknown as Record<string, unknown>;
  g.SpeechRecognition = HostRecognizer;
  g.webkitSpeechRecognition = HostRecognizer;

  // Pilot voices: map the browser's utterance settings onto Claude's four voices.
  const VOICES = ['airy', 'glassy', 'rounded', 'buttery'];
  type Utterance = {
    text: string;
    pitch: number;
    rate: number;
    voice: { name: string; lang: string } | null;
    lang: string;
    onstart: (() => void) | null;
    onend: (() => void) | null;
    onerror: (() => void) | null;
  };
  class HostUtterance implements Utterance {
    pitch = 1;
    rate = 1;
    voice: { name: string; lang: string } | null = null;
    lang = 'en-US';
    onstart: (() => void) | null = null;
    onend: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(public text: string) {}
  }
  const fakeVoices = VOICES.map((name) => ({ name, lang: 'en-US' }));
  const synth = {
    getVoices: () => fakeVoices,
    addEventListener: () => {},
    speak(u: Utterance) {
      const t = tts;
      if (!t) {
        // No host voice (or the viewer turned it off): show the text only.
        u.onstart?.();
        setTimeout(() => u.onend?.(), 50);
        return;
      }
      const rate = Math.max(0.7, Math.min(1.5, u.rate || 1));
      u.onstart?.();
      t.speak(u.text, { voice: u.voice?.name ?? 'buttery', rate })
        .then(() => u.onend?.())
        .catch(() => u.onerror?.());
    },
    cancel() {
      tts?.stop().catch(() => {});
    },
  };
  g.speechSynthesis = synth;
  g.SpeechSynthesisUtterance = HostUtterance;
}

export {};
