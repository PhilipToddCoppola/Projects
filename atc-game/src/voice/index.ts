export { createVoiceController } from './voiceController.ts';
export type { VoiceController, VoiceControllerOptions, IssueResult, RadioLogEntry } from './voiceController.ts';
export { mountRadioPanel } from './radioPanel.ts';
export { normalizeSpoken } from './normalize.ts';
export { registerTelephony, spokenCallsign } from './callsign.ts';
export { speechRecognitionSupported } from './recognition.ts';

import { createVoiceController, type VoiceControllerOptions } from './voiceController.ts';
import { mountRadioPanel } from './radioPanel.ts';

/**
 * One-call setup for the game: mounts the radio panel in `container` and
 * starts push-to-talk on Space. Example in main.ts:
 *
 *   setupVoice(document.getElementById('radio')!, {
 *     issue: text => sim.issue(text),
 *     getCallsigns: () => sim.callsigns(),
 *   });
 */
export function setupVoice(container: HTMLElement, opts: Pick<VoiceControllerOptions, 'issue' | 'getCallsigns' | 'key'>) {
  const panel = mountRadioPanel(container);
  const controller = createVoiceController({
    ...opts,
    onLog: panel.addLog,
    onState: panel.setState,
    onInterim: panel.setInterim,
  });
  panel.attach(controller);
  return controller;
}
