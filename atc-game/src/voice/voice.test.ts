import { expect, test } from 'vitest';
import { normalizeSpoken } from './normalize.ts';
import { tokenizeWithNumbers } from './numbers.ts';
import { spokenCallsign } from './callsign.ts';

const eq = (a: unknown, b: unknown) => expect(a).toBe(b);
const eqDeep = (a: unknown, b: unknown) => expect(a).toEqual(b);
const KNOWN = ['N123AB', 'UAL452', 'SKY302', 'DAL88', 'N7WX'];
const norm = (s: string) => normalizeSpoken(s, KNOWN).text;

test('numbers', () => {
  eqDeep(tokenizeWithNumbers('heading two seven zero'), ['heading', '270']);
  eqDeep(tokenizeWithNumbers('zero niner zero'), ['090']);
  eqDeep(tokenizeWithNumbers('three thousand five hundred'), ['3500']);
  eqDeep(tokenizeWithNumbers('one zero thousand'), ['10000']);
  eqDeep(tokenizeWithNumbers('ten thousand'), ['10000']);
  eqDeep(tokenizeWithNumbers('two hundred ten knots'), ['210', 'knots']);
  eqDeep(tokenizeWithNumbers('climb to 3,000'), ['climb', 'to', '3000']);
  eqDeep(tokenizeWithNumbers('one two four point three five'), ['124.35']);
  eqDeep(tokenizeWithNumbers('descend to three thousand'), ['descend', 'to', '3000']);
});

test('spoken phraseology to parser text', () => {
  eq(
    norm('November one two three alpha bravo turn left heading two seven zero climb and maintain three thousand'),
    'N123AB turn left heading 270, climb 3000',
  );
  eq(norm('United 452, descend and maintain 4,000'), 'UAL452 descend 4000');
  eq(norm('united four five two fly heading zero niner zero'), 'UAL452 heading 090');
  eq(norm('Sky three zero two reduce speed to one eight zero knots'), 'SKY302 reduce speed 180');
  eq(norm('delta eighty eight climb flight level two four zero'), 'DAL88 climb 24000');
  eq(norm('three alpha bravo right heading 120'), 'N123AB turn right heading 120');
  eq(norm('November seven whiskey x-ray maintain 2500'), 'N7WX maintain 2500');
  eq(norm('N123AB maintain 180 knots'), 'N123AB speed 180');
  eq(norm('n123ab turn right 90'), 'N123AB turn right heading 090');
});

test('unknown callsign and leftover words', () => {
  const r = normalizeSpoken('november nine nine zulu climb 3000', KNOWN);
  eq(r.callsign, null);
  const r2 = normalizeSpoken('N123AB cleared to land runway two seven', KNOWN);
  eq(r2.callsign, 'N123AB');
  eqDeep(r2.instructions, []);
  expect(Boolean(r2.leftover.includes('cleared'))).toBe(true);
});

test('spoken callsign', () => {
  eq(spokenCallsign('N123AB'), 'November One Two Three Alpha Bravo');
  eq(spokenCallsign('UAL452'), 'United Four Five Two');
});

test('game airline telephony', async () => {
  const { registerTelephony } = await import('./callsign.ts');
  registerTelephony('Skyline', 'SKY');
  eq(norm('skyline three zero two climb and maintain five thousand'), 'SKY302 climb 5000');
  eq(spokenCallsign('SKY302'), 'Skyline Three Zero Two');
});
