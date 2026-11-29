import type { InputBackend } from './types';
import { UnsupportedPlatformError } from './types';

export interface BackendOptions {
  useScanCodes: boolean;
}

/** Create the native backend for the current OS. Loaded lazily so tests can avoid native code. */
export function createNativeBackend(opts: BackendOptions): InputBackend {
  if (process.platform === 'win32') {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Win32Backend } = require('./win32') as typeof import('./win32');
    return new Win32Backend(opts);
  }
  if (process.platform === 'linux') {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { X11Backend } = require('./x11') as typeof import('./x11');
    return new X11Backend();
  }
  throw new UnsupportedPlatformError(`Input playback is not supported on ${process.platform}`);
}

/**
 * Dry-run backend: performs no input injection (logs instead), but still reads the screen
 * through the real backend so conditions behave like a real run. Used by "Simulate".
 */
export class DryRunBackend implements InputBackend {
  readonly name = 'dry-run';
  log: string[] = [];
  private pos = { x: 0, y: 0 };
  constructor(private real: InputBackend | null) {
    if (real) this.pos = real.cursorPos();
  }
  private rec(s: string) { if (this.log.length < 10000) this.log.push(s); }
  keyDown(k: { id: string }) { this.rec(`keyDown ${k.id}`); }
  keyUp(k: { id: string }) { this.rec(`keyUp ${k.id}`); }
  mouseDown(b: string) { this.rec(`mouseDown ${b}`); }
  mouseUp(b: string) { this.rec(`mouseUp ${b}`); }
  moveAbs(x: number, y: number) { this.pos = { x, y }; this.rec(`move ${x},${y}`); }
  moveRel(dx: number, dy: number) { this.pos = { x: this.pos.x + dx, y: this.pos.y + dy }; this.rec(`moveRel ${dx},${dy}`); }
  scroll(dx: number, dy: number) { this.rec(`scroll ${dx},${dy}`); }
  typeChar(ch: string) { this.rec(`type ${ch}`); }
  cursorPos() { return { ...this.pos }; }
  pixel(x: number, y: number) { return this.real?.pixel(x, y) ?? null; }
  capture(x: number, y: number, w: number, h: number) { return this.real?.capture(x, y, w, h) ?? null; }
  virtualScreen() { return this.real?.virtualScreen() ?? { x: 0, y: 0, w: 1920, h: 1080 }; }
  foregroundWindow() { return this.real?.foregroundWindow() ?? null; }
  activateWindow(t: string) { this.rec(`activate ${t}`); return true; }
  beginHighPrecision() { this.real?.beginHighPrecision?.(); }
  endHighPrecision() { this.real?.endHighPrecision?.(); }
  dispose() { this.real?.dispose?.(); }
}
