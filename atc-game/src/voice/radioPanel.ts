// A small on-screen radio: shows when you are transmitting, the words being
// heard, and a log of the frequency. It has a hold-to-talk button for touch
// screens; there is no text box, because commands are spoken only.

import type { PttState } from './recognition.ts';
import type { RadioLogEntry, VoiceController } from './voiceController.ts';

const STYLE = `
.radio-panel { font: 13px/1.4 ui-monospace, Menlo, Consolas, monospace; color: #cfe8cf;
  background: #0b1410; border: 1px solid #1f3a2a; border-radius: 6px; padding: 8px;
  display: flex; flex-direction: column; gap: 6px; min-width: 260px; }
.radio-panel .ptt { all: unset; cursor: pointer; text-align: center; padding: 8px; border-radius: 4px;
  background: #16261d; border: 1px solid #2c5a3f; user-select: none; touch-action: none; }
.radio-panel .ptt[data-state="listening"] { background: #7a1d1d; border-color: #e05050; color: #fff; }
.radio-panel .ptt[data-state="processing"] { background: #4a3b10; border-color: #c9a227; }
.radio-panel .ptt[data-state="unsupported"], .radio-panel .ptt[data-state="error"] { border-color: #c9a227; }
.radio-panel .live { min-height: 1.4em; color: #fff; opacity: .85; font-style: italic; }
.radio-panel .log { max-height: 220px; overflow-y: auto; display: flex; flex-direction: column; gap: 2px; }
.radio-panel .atc { color: #9fd3ff; }
.radio-panel .atc small { color: #6b8aa3; display: block; }
.radio-panel .pilot { color: #b8f5b8; }
.radio-panel .system { color: #c9a227; }
`;

export interface RadioPanel {
  setState(state: PttState, detail?: string): void;
  setInterim(text: string): void;
  addLog(entry: RadioLogEntry): void;
  /** Connects the hold-to-talk button to a controller created after the panel. */
  attach(controller: VoiceController): void;
}

export function mountRadioPanel(container: HTMLElement, keyLabel = 'Space'): RadioPanel {
  if (!document.getElementById('radio-panel-style')) {
    const s = document.createElement('style');
    s.id = 'radio-panel-style';
    s.textContent = STYLE;
    document.head.appendChild(s);
  }
  const root = document.createElement('div');
  root.className = 'radio-panel';
  const btn = document.createElement('button');
  btn.className = 'ptt';
  btn.type = 'button';
  const live = document.createElement('div');
  live.className = 'live';
  const logEl = document.createElement('div');
  logEl.className = 'log';
  root.append(btn, live, logEl);
  container.appendChild(root);

  const idleLabel = `Hold ${keyLabel} to talk`;
  btn.textContent = idleLabel;
  btn.dataset.state = 'idle';

  const add = (cls: string, html: string) => {
    const div = document.createElement('div');
    div.className = cls;
    div.innerHTML = html;
    logEl.appendChild(div);
    logEl.scrollTop = logEl.scrollHeight;
  };
  const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

  return {
    setState(state, detail) {
      btn.dataset.state = state;
      btn.textContent =
        state === 'listening' ? 'Transmitting… release to send'
          : state === 'processing' ? 'Recognising…'
            : state === 'unsupported' ? 'Voice not available in this browser'
              : idleLabel;
      if (state !== 'listening') live.textContent = '';
      if (detail) add('system', esc(detail));
    },
    setInterim(text) {
      live.textContent = text;
    },
    addLog(e) {
      if (e.kind === 'atc') add('atc', `ATC: ${esc(e.heard)}<small>→ ${esc(e.sent || '(nothing understood)')}</small>`);
      else if (e.kind === 'pilot') add('pilot', `${esc(e.callsign)}: ${esc(e.text)}`);
      else add('system', esc(e.text));
    },
    attach(controller) {
      btn.addEventListener('pointerdown', (ev) => { ev.preventDefault(); btn.setPointerCapture(ev.pointerId); controller.press(); });
      btn.addEventListener('pointerup', () => controller.release());
      btn.addEventListener('pointercancel', () => controller.release());
    },
  };
}
