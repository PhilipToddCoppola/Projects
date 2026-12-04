/**
 * Simulation clock. Real time goes in, fixed-size simulation steps come out, so
 * the sim behaves identically at 1x, 4x or when the browser drops frames.
 */
export class SimClock {
  /** Seconds of simulated time since the session started. */
  elapsed = 0;
  /** Simulated seconds per real second. */
  timeScale = 1;
  paused = false;
  readonly stepSeconds: number;
  /** Time of day the session starts, seconds after 0000Z. */
  readonly startOfDay: number;
  private accumulator = 0;
  /** Guards against a "spiral of death" after a long tab sleep. */
  private readonly maxStepsPerAdvance = 2000;

  constructor(opts: { stepSeconds?: number; startOfDay?: number } = {}) {
    this.stepSeconds = opts.stepSeconds ?? 0.25;
    this.startOfDay = opts.startOfDay ?? 14 * 3600; // GUESS: start shifts at 1400Z
  }

  /** Feed real elapsed seconds; returns how many fixed steps the sim should run. */
  advance(realSeconds: number): number {
    if (this.paused || realSeconds <= 0) return 0;
    this.accumulator += realSeconds * this.timeScale;
    let steps = Math.floor(this.accumulator / this.stepSeconds);
    if (steps > this.maxStepsPerAdvance) {
      steps = this.maxStepsPerAdvance;
      this.accumulator = 0;
    } else {
      this.accumulator -= steps * this.stepSeconds;
    }
    return steps;
  }

  tick(): void {
    this.elapsed += this.stepSeconds;
  }

  /** "1404:27Z" style clock string. */
  zulu(): string {
    const t = Math.floor(this.startOfDay + this.elapsed) % 86400;
    const hh = String(Math.floor(t / 3600)).padStart(2, '0');
    const mm = String(Math.floor((t % 3600) / 60)).padStart(2, '0');
    const ss = String(t % 60).padStart(2, '0');
    return `${hh}${mm}:${ss}Z`;
  }
}
