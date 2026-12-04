# ATC Game: Millbrook Approach

A 2D air traffic control game. This first slice is a top-down radar scope for a
small rural airport (fictional **KMBK Millbrook Regional**, one runway 09/27).

## Run

```sh
cd atc-game
npm install
npm run dev     # open the printed URL
npm test        # simulation unit tests
npm run build   # type-check + production build into dist/
```

## Controls

| Key / mouse | Action |
| --- | --- |
| `P` | Pause / resume |
| `[` / `]` | Simulation speed 1x, 2x, 4x, 8x, 16x |
| Scroll | Zoom |
| Drag | Pan |
| `Home` | Reset view |
| Click target or strip | Select aircraft |
| Space | Reserved for push-to-talk (voice module) |

Pilots are controlled by **voice only**. The only typing in the game is notes on
the flight strips. For development, `?dev` in the URL shows a typed command box
(`N123AB turn left heading 270 climb and maintain 3000`, or `N123AB L270 A30 S100`).
`?seed=7` makes traffic reproducible.

## Layout

```
src/sim/      Simulation only, no DOM: aircraft physics, clock, radar sweep,
              traffic, command parser + pilot readbacks. Unit tested.
src/render/   Canvas drawing of the scope (reads sim state, never changes it).
src/input/    Keyboard and mouse for the scope.
src/ui/       DOM panels: flight strip board, frequency log.
src/voice/    Push-to-talk speech (separate work stream).
```

The voice module calls `sim.issue(text)` with normalized text and gets back
`{ ok, readback, error }`; `sim.callsigns()` lists aircraft on frequency.

## Guesses to revisit

- Airport, fixes, airline (`Skyline`/SKY) and callsigns are invented.
- No wind: ground speed = airspeed, magnetic = true heading. Runway 27 in use.
- Aircraft performance is ballpark POH numbers.
- Radar sweep is 4.8 s (ASR-9). Data block layout is STARS-like, not exact.
- Conflict alert uses 3 NM / 1,000 ft.
- No landings, approaches, or ground movement yet: arrivals fly through.
