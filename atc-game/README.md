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
| `G` or the HUD button | Switch between radar and the close-up ground view |
| Click target or strip | Select aircraft |
| Space | Reserved for push-to-talk (voice module) |

Pilots are controlled by **voice only**. The only typing in the game is notes on
the flight strips. For development, `?dev` in the URL shows a typed command box
(`N123AB turn left heading 270 climb and maintain 3000`, or `N123AB L270 A30 S100`).
`?seed=7` makes traffic reproducible.

## What you say

Each aircraft's intent is on its strip (ARRIVAL, DEPARTURE, OVERFLIGHT) and on
the third line of its radar data block (`ARR`, `DEP CEDAR`, `OVR HAWKS`,
`ARR LND27` once cleared to land).

| Situation | Say (callsign first) |
| --- | --- |
| Vector | "turn left heading two seven zero", "climb and maintain four thousand" |
| Send to a fix | "proceed direct Cedar" |
| Arrival | "cleared visual approach runway two seven", then "runway two seven, cleared to land" |
| Missed it | "go around" |
| Departure at the ramp | "taxi to runway two seven via Bravo, Alpha" |
| At the hold line | "runway two seven, cleared for takeoff" or "line up and wait" |
| After landing | "taxi to the ramp via Alpha, Bravo" |
| Ground traffic | "hold position", "continue taxi" |

Arrivals with no instructions fly to the Millbrook VOR and hold there.
Arrivals not cleared to land go around half a mile out. Departures call ready at
the hold line. Overflights fly their own route between two gate fixes.
`?traffic=5` raises the traffic cap (default 3).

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
- Visual approach model: the pilot flies to a point 5 NM out on final (7 NM for
  fast types) and then a 3 degree glide path. Holding is a simple orbit.
- Ground layout (parallel taxiway Alpha, connectors A1 to A4, Bravo to the ramp,
  hold lines 200 ft from the runway) is invented. Taxi speed 15 kt.
- IFR departures fly runway heading until given a heading or a fix; VFR
  departures turn toward their exit fix on their own after 2 NM.
- Pilots call "Ground" at the ramp, "Tower" on final and at the hold line,
  "Approach" when checking in airborne. One controller works all of them.
