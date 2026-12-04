// Glue between the microphone, the game's command parser and the pilots.
//
//   hold Space -> speech recognition -> normalizeSpoken() -> sim.issue(text)
//              -> pilot reads back with speech synthesis

import { spokenCallsign } from './callsign.ts';
import { normalizeSpoken, type NormalizedTransmission, type SpokenFix } from './normalize.ts';
import { micKeyDown, micKeyUp, speakAsPilot } from './pilotVoice.ts';
import { createPushToTalk, type DictationApi, type PttState } from './recognition.ts';

/** Matches Simulation#issue in src/sim. */
export interface IssueResult { ok: boolean; readback?: string; error?: string }

export type RadioLogEntry =
  | { kind: 'atc'; heard: string; sent: string; callsign: string | null }
  /** fromGame: the game already logged this readback itself (e.g. sim.onRadio). */
  | { kind: 'pilot'; callsign: string; text: string; fromGame: boolean }
  | { kind: 'system'; text: string };

export interface VoiceControllerOptions {
  issue(text: string): IssueResult;
  getCallsigns(): string[];
  /** Named fixes the controller can send aircraft direct to. */
  getFixes?(): SpokenFix[];
  onLog?(entry: RadioLogEntry): void;
  onState?(state: PttState, detail?: string): void;
  onInterim?(text: string): void;
  /**
   * Set when the game speaks every pilot message itself (see speakAsPilot), so
   * readbacks returned by issue() are not spoken twice.
   */
  gameSpeaksReadbacks?: boolean;
  /** Push-to-talk key, as KeyboardEvent.code. Default "Space". */
  key?: string;
}

export interface VoiceController {
  /** Use the claude.ai artifact dictation capability for speech input. */
  useDictation(d: DictationApi): void;
  /** Hold-to-talk from an on-screen button. */
  press(): void;
  release(): void;
  /** Runs a transcript as if it had been spoken. For tests and a dev console only. */
  handleTranscript(alternatives: string | string[]): void;
  destroy(): void;
}

/** Picks the recogniser guess that makes the most sense to the game. */
function pickBest(alternatives: string[], callsigns: string[], fixes: SpokenFix[]): NormalizedTransmission {
  const scored = alternatives.map((alt, rank) => {
    const n = normalizeSpoken(alt, callsigns, fixes);
    const score = (n.callsign ? 10 : 0) + n.instructions.length * 3 - n.leftover.length - rank * 0.5;
    return { n, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored[0].n;
}

export function createVoiceController(opts: VoiceControllerOptions): VoiceController {
  const log = (e: RadioLogEntry) => opts.onLog?.(e);

  const pilotSays = (callsign: string, text: string, fromGame = false) => {
    speakAsPilot(callsign, text, { onStart: () => log({ kind: 'pilot', callsign, text, fromGame }) });
  };

  const handleTranscript = (input: string | string[]) => {
    const alternatives = (Array.isArray(input) ? input : [input]).filter(a => a.trim());
    if (!alternatives.length) return;
    const best = pickBest(alternatives, opts.getCallsigns(), opts.getFixes?.() ?? []);
    log({ kind: 'atc', heard: alternatives[0], sent: best.text, callsign: best.callsign });

    if (!best.callsign) {
      // Nobody recognises their callsign, so nobody answers. That is what
      // happens on a real frequency too.
      log({ kind: 'system', text: 'No aircraft recognised its callsign.' });
      return;
    }
    if (!best.instructions.length && !best.leftover.length) {
      // Just the callsign: the pilot answers the call.
      pilotSays(best.callsign, `${spokenCallsign(best.callsign)}, go ahead`);
      return;
    }

    const result = opts.issue(best.text);
    if (result.readback) {
      // Includes "unable" replies, which come back with ok: false.
      if (!opts.gameSpeaksReadbacks) pilotSays(best.callsign, result.readback, true);
    } else if (result.ok) {
      pilotSays(best.callsign, `Wilco, ${spokenCallsign(best.callsign)}`);
    } else {
      if (result.error) log({ kind: 'system', text: `${result.error} (heard "${alternatives[0]}")` });
      pilotSays(best.callsign, `Say again for ${spokenCallsign(best.callsign)}`);
    }
  };

  const ptt = createPushToTalk({
    key: opts.key,
    onTransmission: handleTranscript,
    onInterim: opts.onInterim,
    onKeyDown: micKeyDown,
    onState: (s, d) => {
      if (s !== 'listening') micKeyUp();
      opts.onState?.(s, d);
    },
  });

  return {
    useDictation: ptt.useDictation,
    press: ptt.press,
    release: ptt.release,
    handleTranscript,
    destroy: ptt.destroy,
  };
}
