# Voice (push-to-talk)

Commands to pilots are spoken only. Hold **Space** (or the on-screen button), say the callsign then the instruction, release.

- `recognition.ts` hold-to-talk on the Web Speech API (Chrome, Edge, Safari; Firefox has no speech recognition).
- `numbers.ts`, `callsign.ts`, `normalize.ts` turn ATC phrasing into the parser's text:
  "november one two three alpha bravo turn left heading two seven zero climb and maintain three thousand" → `N123AB turn left heading 270, climb 3000`.
  Handles niner/tree/fife, "flight level", airline names (United → UAL), and short callsigns ("three alpha bravo").
- `voiceController.ts` sends the text to `sim.issue(text)` and has the pilot read back. Unknown callsign: nobody answers. Not understood: "Say again".
- `pilotVoice.ts` one voice, pitch and pace per aircraft; pilots wait while you transmit.
- `radioPanel.ts` transmit indicator, live words and a frequency log. No text box.

Wire it into the game with `setupVoice(container, { issue: t => sim.issue(t), getCallsigns: () => sim.callsigns() })`.

`voice-demo.html` tries it without the radar. Tests: `node --test tests/voice.test.ts`.
