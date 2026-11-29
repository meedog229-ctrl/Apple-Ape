/** Thrown inside the interpreter to unwind on user stop. */
export class StopSignal extends Error { constructor() { super('stopped'); } }
/** Thrown when the macro's max-runtime safety cap is hit. */
export class TimeoutSignal extends Error { constructor() { super('max runtime reached'); } }

export const CTRL_RUN = 0;
export const CTRL_PAUSE = 1;
export const CTRL_STOP = 2;
/** ctrl[CTRL_HELD_OFFSET + slot] = 1 while the run holds that input down */
export const CTRL_HELD_OFFSET = 2;

export interface Clock {
  /** Virtual milliseconds (excludes time spent paused). */
  now(): number;
  /** Block until virtual time `t`. Throws StopSignal / TimeoutSignal. */
  sleepUntil(t: number): void;
  /** Honour pause/stop requests. Throws StopSignal / TimeoutSignal. */
  checkpoint(): void;
  /** Optional: measure OS sleep accuracy before the first timed event. */
  calibrate?(): void;
}

/**
 * Real-time clock for the worker thread.
 *
 * Sleeps use Atomics.wait on the shared control word, so a stop/pause request from the main
 * thread (Atomics.notify) wakes the worker instantly instead of after the current delay.
 * The final ~1 ms of each wait is spun for sub-millisecond accuracy.
 */
export class AtomicClock implements Clock {
  private pausedTotal = 0;
  private readonly deadline: number | null;

  constructor(private ctrl: Int32Array, maxRuntimeMs: number, private onPauseChange?: (paused: boolean) => void) {
    this.deadline = maxRuntimeMs > 0 ? performance.now() + maxRuntimeMs : null;
  }

  now(): number {
    return performance.now() - this.pausedTotal;
  }

  checkpoint(): void {
    let state = Atomics.load(this.ctrl, 0);
    if (state === CTRL_PAUSE) {
      this.onPauseChange?.(true);
      const start = performance.now();
      while ((state = Atomics.load(this.ctrl, 0)) === CTRL_PAUSE) Atomics.wait(this.ctrl, 0, CTRL_PAUSE, 1000);
      this.pausedTotal += performance.now() - start;
      this.onPauseChange?.(false);
    }
    if (state === CTRL_STOP) throw new StopSignal();
    if (this.deadline !== null && performance.now() - this.pausedTotal > this.deadline) throw new TimeoutSignal();
  }

  /**
   * Learned OS oversleep (ms). Windows without a raised timer resolution wakes up to ~15 ms
   * late; Linux typically < 0.1 ms. We wait until `margin` before the deadline and spin the rest,
   * so accuracy holds on any platform while CPU use stays low where the OS timer is precise.
   */
  private margin = 1;

  /** Measure how late short OS sleeps wake up (≤ a few ms on coarse timers), so the first event is already accurate. */
  calibrate(): void {
    let worst = 0;
    for (let i = 0; i < 3; i++) {
      const before = performance.now();
      Atomics.wait(this.ctrl, 0, CTRL_RUN, 1);
      worst = Math.max(worst, performance.now() - before - 1);
      if (Atomics.load(this.ctrl, 0) !== CTRL_RUN) break;
    }
    this.margin = Math.min(20, Math.max(0.5, worst + 0.5));
  }

  sleepUntil(t: number): void {
    for (;;) {
      this.checkpoint();
      let rem = t - this.now();
      if (rem <= 0) return;
      if (this.deadline !== null) rem = Math.min(rem, this.deadline - this.now() + 0.5);
      if (rem > this.margin + 0.25) {
        const req = rem - this.margin;
        const before = performance.now();
        const r = Atomics.wait(this.ctrl, 0, CTRL_RUN, req);
        if (r === 'timed-out') {
          const over = performance.now() - before - req + 0.25;
          // grow immediately, shrink slowly
          this.margin = over > this.margin ? Math.min(20, over) : Math.max(0.5, this.margin * 0.95 + over * 0.05);
        }
      } else {
        const until = this.now() + rem;
        while (this.now() < until) {
          if (Atomics.load(this.ctrl, 0) !== CTRL_RUN) break;
        }
      }
    }
  }
}

/** Deterministic clock for unit tests: sleeping advances virtual time instantly. */
export class VirtualClock implements Clock {
  t = 0;
  stopAt = Infinity;
  checkpoints = 0;
  now() { return this.t; }
  checkpoint() {
    this.checkpoints++;
    if (this.t >= this.stopAt) throw new StopSignal();
  }
  sleepUntil(t: number) {
    this.checkpoint();
    if (t > this.t) this.t = Math.min(t, this.stopAt);
    this.checkpoint();
  }
}
