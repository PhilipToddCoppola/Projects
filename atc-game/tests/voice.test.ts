import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSpoken } from '../src/voice/normalize.ts';
import { tokenizeWithNumbers } from '../src/voice/numbers.ts';
import { spokenCallsign } from '../src/voice/callsign.ts';

const KNOWN = ['N123AB', 'UAL452', 'SKY302', 'DAL88', 'N7WX'];
const norm = (s: string) => normalizeSpoken(s, KNOWN).text;

test('numbers', () => {
  assert.deepEqual(tokenizeWithNumbers('heading two seven zero'), ['heading', '270']);
  assert.deepEqual(tokenizeWithNumbers('zero niner zero'), ['090']);
  assert.deepEqual(tokenizeWithNumbers('three thousand five hundred'), ['3500']);
  assert.deepEqual(tokenizeWithNumbers('one zero thousand'), ['10000']);
  assert.deepEqual(tokenizeWithNumbers('ten thousand'), ['10000']);
  assert.deepEqual(tokenizeWithNumbers('two hundred ten knots'), ['210', 'knots']);
  assert.deepEqual(tokenizeWithNumbers('climb to 3,000'), ['climb', 'to', '3000']);
  assert.deepEqual(tokenizeWithNumbers('one two four point three five'), ['124.35']);
  assert.deepEqual(tokenizeWithNumbers('descend to three thousand'), ['descend', 'to', '3000']);
});

test('spoken phraseology to parser text', () => {
  assert.equal(
    norm('November one two three alpha bravo turn left heading two seven zero climb and maintain three thousand'),
    'N123AB turn left heading 270, climb 3000',
  );
  assert.equal(norm('United 452, descend and maintain 4,000'), 'UAL452 descend 4000');
  assert.equal(norm('united four five two fly heading zero niner zero'), 'UAL452 heading 090');
  assert.equal(norm('Sky three zero two reduce speed to one eight zero knots'), 'SKY302 reduce speed 180');
  assert.equal(norm('delta eighty eight climb flight level two four zero'), 'DAL88 climb 24000');
  assert.equal(norm('three alpha bravo right heading 120'), 'N123AB turn right heading 120');
  assert.equal(norm('November seven whiskey x-ray maintain 2500'), 'N7WX maintain 2500');
  assert.equal(norm('N123AB maintain 180 knots'), 'N123AB speed 180');
  assert.equal(norm('n123ab turn right 90'), 'N123AB turn right heading 090');
});

test('unknown callsign and leftover words', () => {
  const r = normalizeSpoken('november nine nine zulu climb 3000', KNOWN);
  assert.equal(r.callsign, null);
  const r2 = normalizeSpoken('N123AB cleared to land runway two seven', KNOWN);
  assert.equal(r2.callsign, 'N123AB');
  assert.deepEqual(r2.instructions, []);
  assert.ok(r2.leftover.includes('cleared'));
});

test('spoken callsign', () => {
  assert.equal(spokenCallsign('N123AB'), 'November One Two Three Alpha Bravo');
  assert.equal(spokenCallsign('UAL452'), 'United Four Five Two');
});
