import type { Simulation } from '../sim/simulation';
import { flightStatus } from '../sim/simulation';
import type { Aircraft } from '../sim/aircraft';

/**
 * Flight progress strip board. The only place the player types: free-hand notes
 * on each strip, like a controller scribbling on a paper strip. Notes are UI
 * state, not simulation state.
 */
export class StripBoard {
  private notes = new Map<string, string>();
  private rendered = new Map<string, HTMLElement>();

  constructor(
    private root: HTMLElement,
    private onSelect: (callsign: string) => void,
  ) {}

  update(sim: Simulation, selected?: string): void {
    const live = new Set(sim.callsigns());
    for (const [cs, el] of this.rendered) {
      if (!live.has(cs)) {
        el.remove();
        this.rendered.delete(cs);
        this.notes.delete(cs);
      }
    }
    for (const a of sim.aircraft) {
      let el = this.rendered.get(a.callsign);
      if (!el) {
        el = this.createStrip(a.callsign, a.type, a.flightRule);
        el.classList.add(a.intent);
        this.root.appendChild(el);
        this.rendered.set(a.callsign, el);
      }
      el.classList.toggle('selected', a.callsign === selected);
      const assigned = el.querySelector<HTMLElement>('.assigned')!;
      const text = `${a.type}/${a.perf.wake}  ${a.flightRule}\nA${Math.round(a.targetAltitude / 100)
        .toString()
        .padStart(3, '0')}  H${Math.round(a.targetHeading).toString().padStart(3, '0')}  S${Math.round(a.targetSpeed)}`;
      if (assigned.textContent !== text) assigned.textContent = text;
      const intent = el.querySelector<HTMLElement>('.intent')!;
      const want = intentLine(a, sim.airport.icao);
      if (intent.textContent !== want) intent.textContent = want;
      const status = el.querySelector<HTMLElement>('.status')!;
      const st = flightStatus(a);
      if (status.textContent !== st) status.textContent = st;
    }
    const empty = this.root.querySelector('.empty');
    if (sim.aircraft.length === 0 && !empty) {
      this.root.insertAdjacentHTML('beforeend', '<p class="empty">No traffic. Quiet day at Millbrook.</p>');
    } else if (sim.aircraft.length > 0 && empty) {
      empty.remove();
    }
  }

  private createStrip(callsign: string, _type: string, rule: 'IFR' | 'VFR'): HTMLElement {
    const el = document.createElement('div');
    el.className = `strip ${rule === 'IFR' ? 'ifr' : 'vfr'}`;
    el.dataset.callsign = callsign;
    const id = document.createElement('div');
    id.className = 'id';
    id.innerHTML =
      '<div class="intent"></div><div class="cs"></div><div class="meta assigned" style="white-space:pre"></div><div class="status"></div>';
    id.querySelector('.cs')!.textContent = callsign;
    const notes = document.createElement('textarea');
    notes.placeholder = 'notes…';
    notes.spellcheck = false;
    notes.value = this.notes.get(callsign) ?? '';
    notes.addEventListener('input', () => this.notes.set(callsign, notes.value));
    el.append(id, notes);
    id.addEventListener('click', () => this.onSelect(callsign));
    return el;
  }
}

/** "ARRIVAL · LAND KMBK", "DEPARTURE → CEDAR", "OVERFLIGHT PINES → HAWKS". */
function intentLine(a: Aircraft, icao: string): string {
  if (a.intent === 'arrival') return `ARRIVAL · LAND ${icao}`;
  if (a.intent === 'departure') return `DEPARTURE → ${a.exitFix ?? '?'}`;
  return `OVERFLIGHT ${a.entryFix ? `${a.entryFix} ` : ''}→ ${a.exitFix ?? '?'}`;
}
