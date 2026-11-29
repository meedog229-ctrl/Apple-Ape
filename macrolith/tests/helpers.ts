import type { KeyDef, MouseButton } from '../src/shared/keys';
import type { Bitmap, InputBackend } from '../src/main/engine/backends/types';
import type { Clock } from '../src/main/engine/clock';
import { newMacro } from '../src/shared/model';
import type { Action, Macro } from '../src/shared/types';
import type { RunOptions } from '../src/main/engine/interpreter';

export interface Ev { t: number; ev: string }

/** Backend that records every injected event with the clock time it happened at. */
export class MockBackend implements InputBackend {
  readonly name = 'mock';
  events: Ev[] = [];
  pos = { x: 0, y: 0 };
  screen: Bitmap = { width: 100, height: 100, data: new Uint8Array(100 * 100 * 4) };
  window = { title: 'Untitled - Notepad', process: 'notepad.exe' };
  failOn?: string;
  constructor(private clock: Clock) {}
  private rec(ev: string) {
    if (this.failOn && ev.startsWith(this.failOn)) throw new Error('injection failed');
    this.events.push({ t: this.clock.now(), ev });
  }
  keyDown(k: KeyDef) { this.rec(`down ${k.id}`); }
  keyUp(k: KeyDef) { this.rec(`up ${k.id}`); }
  mouseDown(b: MouseButton) { this.rec(`mdown ${b}`); }
  mouseUp(b: MouseButton) { this.rec(`mup ${b}`); }
  moveAbs(x: number, y: number) { this.pos = { x, y }; this.rec(`move ${x},${y}`); }
  moveRel(dx: number, dy: number) { this.pos = { x: this.pos.x + dx, y: this.pos.y + dy }; this.rec(`rel ${dx},${dy}`); }
  scroll(dx: number, dy: number) { this.rec(`scroll ${dx},${dy}`); }
  typeChar(ch: string) { this.rec(`type ${ch}`); }
  cursorPos() { return { ...this.pos }; }
  pixel(x: number, y: number): [number, number, number] | null {
    const i = (y * this.screen.width + x) * 4;
    if (x < 0 || y < 0 || x >= this.screen.width || y >= this.screen.height) return null;
    return [this.screen.data[i + 2], this.screen.data[i + 1], this.screen.data[i]];
  }
  capture(x: number, y: number, w: number, h: number): Bitmap {
    const out = new Uint8Array(w * h * 4);
    for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
      const s = ((y + r) * this.screen.width + x + c) * 4, d = (r * w + c) * 4;
      out.set(this.screen.data.subarray(s, s + 4), d);
    }
    return { width: w, height: h, data: out };
  }
  virtualScreen() { return { x: 0, y: 0, w: this.screen.width, h: this.screen.height }; }
  foregroundWindow() { return this.window; }
  activateWindow(t: string) { this.rec(`activate ${t}`); return true; }
  names() { return this.events.map((e) => e.ev); }
}

export function setPixel(b: Bitmap, x: number, y: number, rgb: [number, number, number]) {
  const i = (y * b.width + x) * 4;
  b.data[i] = rgb[2]; b.data[i + 1] = rgb[1]; b.data[i + 2] = rgb[0]; b.data[i + 3] = 255;
}

export const opts = (o: Partial<RunOptions> = {}): RunOptions => ({
  speed: 1, repeatCount: 1, delayBetweenRepeatsMs: 0, randomizePercent: 0, minLoopIterationMs: 1, releaseHeldOnStop: true, ...o,
});

let n = 0;
export const A = {
  down: (key: string): Action => ({ id: `t${n++}`, type: 'keyDown', key }),
  up: (key: string): Action => ({ id: `t${n++}`, type: 'keyUp', key }),
  tap: (key: string): Action => ({ id: `t${n++}`, type: 'keyTap', key }),
  delay: (ms: number, randomMs = 0): Action => ({ id: `t${n++}`, type: 'delay', ms, randomMs }),
  repeat: (count: number, children: Action[]): Action => ({ id: `t${n++}`, type: 'repeat', count, children }),
};

export function macro(actions: Action[], patch: Partial<Macro> = {}): Macro {
  return { ...newMacro('default', 'test'), actions, ...patch };
}
