import type { KeyDef, MouseButton } from '../../../shared/keys';

export interface Bitmap {
  width: number;
  height: number;
  /** BGRA, 4 bytes per pixel, row-major, top-down */
  data: Uint8Array;
}

export interface WindowInfo {
  title: string;
  process: string;
}

/**
 * Synchronous OS input/screen backend. Synchronous on purpose: the player runs in a
 * dedicated worker thread, so blocking calls never stall the UI or the global hook.
 */
export interface InputBackend {
  readonly name: string;
  keyDown(key: KeyDef): void;
  keyUp(key: KeyDef): void;
  mouseDown(button: MouseButton): void;
  mouseUp(button: MouseButton): void;
  moveAbs(x: number, y: number): void;
  moveRel(dx: number, dy: number): void;
  /** notches; dy > 0 = scroll down, dx > 0 = scroll right */
  scroll(dx: number, dy: number): void;
  typeChar(ch: string): void;
  cursorPos(): { x: number; y: number };
  pixel(x: number, y: number): [number, number, number] | null;
  capture(x: number, y: number, w: number, h: number): Bitmap | null;
  virtualScreen(): { x: number; y: number; w: number; h: number };
  foregroundWindow(): WindowInfo | null;
  activateWindow(titleContains: string): boolean;
  beginHighPrecision?(): void;
  endHighPrecision?(): void;
  dispose?(): void;
}

export class UnsupportedPlatformError extends Error {}
