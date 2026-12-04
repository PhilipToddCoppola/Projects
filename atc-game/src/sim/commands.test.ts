import { describe, expect, it } from 'vitest';
import { formatReadback, parseCommand, spokenAltitude } from './commands';

describe('parseCommand', () => {
  it('parses phraseology', () => {
    expect(parseCommand('N123AB turn left heading 270, climb and maintain 3000, speed 120')).toEqual({
      ok: true,
      callsign: 'N123AB',
      commands: [
        { kind: 'heading', heading: 270, turn: 'left' },
        { kind: 'altitude', altitude: 3000 },
        { kind: 'speed', speed: 120 },
      ],
    });
  });

  it('parses shorthand', () => {
    const r = parseCommand('sky302 R090 A45 S180');
    expect(r).toEqual({
      ok: true,
      callsign: 'SKY302',
      commands: [
        { kind: 'heading', heading: 90, turn: 'right' },
        { kind: 'altitude', altitude: 4500 },
        { kind: 'speed', speed: 180 },
      ],
    });
  });

  it('parses fly heading and descend', () => {
    const r = parseCommand('N1 fly heading 360 descend and maintain 2,500');
    expect(r.ok && r.commands).toEqual([
      { kind: 'heading', heading: 360 },
      { kind: 'altitude', altitude: 2500 },
    ]);
  });

  it('rejects junk', () => {
    expect(parseCommand('N1 do a barrel roll').ok).toBe(false);
    expect(parseCommand('N1 heading 400').ok).toBe(false);
    expect(parseCommand('N1').ok).toBe(false);
  });
});

describe('readback', () => {
  it('speaks like a pilot', () => {
    expect(spokenAltitude(4500)).toBe('four thousand five hundred');
    expect(spokenAltitude(11000)).toBe('one one thousand');
    expect(
      formatReadback('November One Two Three', [
        { kind: 'heading', heading: 270, turn: 'left' },
        { kind: 'altitude', altitude: 3000 },
      ], 2000),
    ).toBe('Turn left heading two seven zero, climb and maintain three thousand, November One Two Three');
  });
});
