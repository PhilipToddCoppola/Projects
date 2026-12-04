import { MILLBROOK } from './sim/airport';
import { Simulation } from './sim/simulation';
import { ScopeView } from './render/view';
import { drawScope, pickTrack } from './render/radarScope';
import { attachControls } from './input/controls';
import { StripBoard } from './ui/strips';
import { RadioLog } from './ui/radioLog';
import { AIRLINES } from './sim/callsigns';
import { createVoiceController, registerTelephony, speakAsPilot, usePilotTts } from './voice/index.ts';

const params = new URLSearchParams(location.search);
const seed = params.has('seed') ? Number(params.get('seed')) : undefined;

const sim = new Simulation(MILLBROOK, { seed, initialTraffic: 4 });
const view = new ScopeView();
let selected: string | undefined;

const canvas = document.getElementById('scope') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;
const clockEl = document.getElementById('clock')!;
const rateEl = document.getElementById('rate')!;
const pausedEl = document.getElementById('paused')!;
const pauseBtn = document.getElementById('btn-pause')!;

const strips = new StripBoard(document.getElementById('strips')!, (cs) => (selected = cs));
const radio = new RadioLog(document.getElementById('radio') as HTMLOListElement);
for (const m of sim.radio) radio.add(m);
sim.onRadio((m) => radio.add(m));

attachControls({
  clock: sim.clock,
  view,
  canvas,
  onPick: (p) => (selected = pickTrack(sim, view, p)),
});

// Typed commands are a developer tool only (?dev). The player talks to pilots by voice.
if (params.has('dev')) {
  const form = document.getElementById('dev-console') as HTMLFormElement;
  const input = document.getElementById('dev-input') as HTMLInputElement;
  form.hidden = false;
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const r = sim.issue(input.value);
    if (!r.ok && !r.readback) radio.add({ time: sim.clock.zulu(), from: 'system', text: r.error ?? 'error' });
    else input.value = '';
  });
}

// Push-to-talk: hold Space (or the MIC button), speak, release.
for (const a of AIRLINES) registerTelephony(a.telephony, a.code);
const pttEl = document.getElementById('ptt')!;
const liveEl = document.getElementById('live')!;
const sysMsg = (text: string) => radio.add({ time: sim.clock.zulu(), from: 'system', text });
// Every pilot transmission from the sim (check-ins, readbacks, unable) is spoken.
sim.onRadio((m) => {
  if (m.from === 'pilot') speakAsPilot(m.callsign ?? m.text, m.text);
});
const voice = createVoiceController({
  gameSpeaksReadbacks: true,
  issue: (text) => sim.issue(text),
  getCallsigns: () => sim.callsigns(),
  onInterim: (text) => (liveEl.textContent = text),
  onState: (state, detail) => {
    pttEl.dataset.state = state;
    pttEl.textContent =
      state === 'listening' ? 'MIC · transmitting'
        : state === 'processing' ? 'MIC · …'
          : state === 'unsupported' ? 'MIC · needs Chrome, Edge or Safari'
            : 'MIC · hold Space';
    if (state !== 'listening') liveEl.textContent = '';
    if (detail) sysMsg(detail);
  },
  onLog: (e) => {
    // The sim logs what it understood and the pilots' readbacks itself.
    // Here we only add what it never saw.
    if (e.kind === 'atc' && !e.callsign) radio.add({ time: sim.clock.zulu(), from: 'controller', text: e.heard });
    else if (e.kind === 'pilot' && !e.fromGame) radio.add({ time: sim.clock.zulu(), from: 'pilot', text: e.text });
    else if (e.kind === 'system') sysMsg(e.text);
  },
});
// Inside a claude.ai artifact the page can't open the mic itself; the
// platform's dictation capability transcribes for us instead.
const claudeApi = (window as unknown as { claude?: { use(name: string): Promise<unknown> } }).claude;
if (typeof claudeApi?.use === 'function') {
  claudeApi.use('dictation').then((d) => { if (d) voice.useDictation(d as Parameters<typeof voice.useDictation>[0]); }, () => {});
  claudeApi.use('tts').then((t) => { if (t) usePilotTts(t as Parameters<typeof usePilotTts>[0]); }, () => {});
}
pttEl.addEventListener('pointerdown', (e) => { e.preventDefault(); pttEl.setPointerCapture(e.pointerId); voice.press(); });
pttEl.addEventListener('pointerup', () => voice.release());
pttEl.addEventListener('pointercancel', () => voice.release());

// Exposed for the voice module and for poking at the sim from devtools.
(window as unknown as { atc: unknown }).atc = { sim, view, voice };

function resize(): void {
  const dpr = window.devicePixelRatio || 1;
  const r = canvas.getBoundingClientRect();
  canvas.width = Math.round(r.width * dpr);
  canvas.height = Math.round(r.height * dpr);
  view.width = r.width;
  view.height = r.height;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener('resize', resize);
resize();

let last = performance.now();
let lastStripUpdate = 0;
function frame(now: number): void {
  const dt = Math.min(1, (now - last) / 1000);
  last = now;
  sim.update(dt);
  drawScope(ctx, sim, view, { selected, nowMs: now });
  clockEl.textContent = sim.clock.zulu();
  rateEl.textContent = `${sim.clock.timeScale}x`;
  pausedEl.hidden = !sim.clock.paused;
  pauseBtn.textContent = sim.clock.paused ? 'Resume' : 'Pause';
  if (now - lastStripUpdate > 250) {
    strips.update(sim, selected);
    lastStripUpdate = now;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
