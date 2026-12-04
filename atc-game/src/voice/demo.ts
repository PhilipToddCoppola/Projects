// Stand-alone page for trying push-to-talk before it is wired into the radar.
// The tiny "sim" here is a stand-in that understands the same text format as
// src/sim/commands.ts and keeps a table of aircraft.

import { setupVoice, spokenCallsign } from './index.ts';

interface Plane { callsign: string; heading: number; altitude: number; speed: number }
const planes: Plane[] = [
  { callsign: 'N123AB', heading: 90, altitude: 2500, speed: 110 },
  { callsign: 'N7WX', heading: 180, altitude: 1500, speed: 95 },
  { callsign: 'UAL452', heading: 270, altitude: 6000, speed: 250 },
  { callsign: 'SKW3341', heading: 45, altitude: 4000, speed: 210 },
];

const DIG = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'niner'];
const digits = (n: string) => [...n].map(d => DIG[Number(d)]).join(' ');
const sayAlt = (ft: number) => {
  const th = Math.floor(ft / 1000);
  const hu = Math.round((ft % 1000) / 100);
  return [th ? `${digits(String(th))} thousand` : '', hu ? `${DIG[hu]} hundred` : ''].filter(Boolean).join(' ');
};

function issue(text: string) {
  const [cs, ...rest] = text.trim().split(/\s+/);
  const plane = planes.find(p => p.callsign === cs.toUpperCase());
  if (!plane) return { ok: false, error: `Unknown callsign ${cs}` };
  const body = rest.join(' ').toLowerCase();
  const parts: string[] = [];
  let m: RegExpExecArray | null;
  const re = /(turn (left|right) heading|heading) (\d+)|(climb|descend|maintain) (\d+)|(reduce speed|increase speed|speed) (\d+)/g;
  let matched = '';
  while ((m = re.exec(body))) {
    matched += m[0];
    if (m[3]) {
      plane.heading = Number(m[3]);
      parts.push(`${m[2] ? `turn ${m[2]} ` : 'fly '}heading ${digits(m[3].padStart(3, '0'))}`);
    } else if (m[5]) {
      plane.altitude = Number(m[5]);
      parts.push(`${m[4] === 'maintain' ? 'maintain' : `${m[4]} and maintain`} ${sayAlt(plane.altitude)}`);
    } else if (m[7]) {
      plane.speed = Number(m[7]);
      parts.push(`speed ${digits(m[7])}`);
    }
  }
  const leftover = body.replace(re, '').replace(/[,\s]+/g, '');
  if (!parts.length || leftover) return { ok: false, error: `Could not understand "${text}"` };
  render();
  const reply = parts.join(', ');
  return { ok: true, readback: `${reply[0].toUpperCase()}${reply.slice(1)}, ${spokenCallsign(plane.callsign)}` };
}

const table = document.getElementById('traffic')!;
function render() {
  table.innerHTML = '<tr><th>Callsign</th><th>Say it as</th><th>Hdg</th><th>Alt</th><th>Spd</th></tr>' +
    planes.map(p => `<tr><td>${p.callsign}</td><td>${spokenCallsign(p.callsign)}</td><td>${String(p.heading).padStart(3, '0')}</td><td>${p.altitude}</td><td>${p.speed}</td></tr>`).join('');
}
render();

const controller = setupVoice(document.getElementById('radio')!, {
  issue,
  getCallsigns: () => planes.map(p => p.callsign),
});
// Dev hook only: run a phrase without a microphone from the browser console,
// e.g. voice.handleTranscript("november one two three alpha bravo climb and maintain three thousand")
(window as unknown as { voice: typeof controller }).voice = controller;
