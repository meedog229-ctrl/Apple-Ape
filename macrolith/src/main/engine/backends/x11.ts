/**
 * Linux/X11 backend (development + automated end-to-end tests under Xvfb).
 * Uses libXtst's XTest extension via koffi. Windows is the shipping target; this backend exists
 * so the full record -> playback loop can be exercised on CI Linux machines.
 */
import koffi from 'koffi';
import type { KeyDef, MouseButton } from '../../../shared/keys';
import type { Bitmap, InputBackend, WindowInfo } from './types';

const BUTTONS: Record<MouseButton, number> = { left: 1, middle: 2, right: 3, x1: 8, x2: 9 };

function load() {
  const x11 = koffi.load('libX11.so.6');
  const xtst = koffi.load('libXtst.so.6');
  const XImage = koffi.struct({
    width: 'int', height: 'int', xoffset: 'int', format: 'int', data: 'void *', byte_order: 'int',
    bitmap_unit: 'int', bitmap_bit_order: 'int', bitmap_pad: 'int', depth: 'int', bytes_per_line: 'int',
    bits_per_pixel: 'int', red_mask: 'ulong', green_mask: 'ulong', blue_mask: 'ulong',
  });
  const V = 'void *';
  return {
    XImage,
    XOpenDisplay: x11.func('XOpenDisplay', V, ['str']),
    XCloseDisplay: x11.func('XCloseDisplay', 'int', [V]),
    XDefaultRootWindow: x11.func('XDefaultRootWindow', 'ulong', [V]),
    XStringToKeysym: x11.func('XStringToKeysym', 'ulong', ['str']),
    XKeysymToKeycode: x11.func('XKeysymToKeycode', 'uint8_t', [V, 'ulong']),
    XFlush: x11.func('XFlush', 'int', [V]),
    XSync: x11.func('XSync', 'int', [V, 'int']),
    XQueryPointer: x11.func('XQueryPointer', 'int', [V, 'ulong', koffi.out(koffi.pointer('ulong')), koffi.out(koffi.pointer('ulong')), koffi.out(koffi.pointer('int')), koffi.out(koffi.pointer('int')), koffi.out(koffi.pointer('int')), koffi.out(koffi.pointer('int')), koffi.out(koffi.pointer('uint'))]),
    XGetImage: x11.func('XGetImage', koffi.pointer(XImage), [V, 'ulong', 'int', 'int', 'uint', 'uint', 'ulong', 'int']),
    XFree: x11.func('XFree', 'int', [V]),
    XDisplayWidth: x11.func('XDisplayWidth', 'int', [V, 'int']),
    XDisplayHeight: x11.func('XDisplayHeight', 'int', [V, 'int']),
    XTestFakeKeyEvent: xtst.func('XTestFakeKeyEvent', 'int', [V, 'uint', 'int', 'ulong']),
    XTestFakeButtonEvent: xtst.func('XTestFakeButtonEvent', 'int', [V, 'uint', 'int', 'ulong']),
    XTestFakeMotionEvent: xtst.func('XTestFakeMotionEvent', 'int', [V, 'int', 'int', 'int', 'ulong']),
    XTestFakeRelativeMotionEvent: xtst.func('XTestFakeRelativeMotionEvent', 'int', [V, 'int', 'int', 'ulong']),
  };
}

export class X11Backend implements InputBackend {
  readonly name = 'x11';
  private L = load();
  private dpy: unknown;
  private root: number;
  private keycodes = new Map<string, number>();

  constructor() {
    this.dpy = this.L.XOpenDisplay(null as unknown as string);
    if (!this.dpy) throw new Error('Cannot open X display (is DISPLAY set?)');
    this.root = this.L.XDefaultRootWindow(this.dpy) as number;
  }

  private code(sym: string): number {
    let c = this.keycodes.get(sym);
    if (c === undefined) {
      c = this.L.XKeysymToKeycode(this.dpy, this.L.XStringToKeysym(sym)) as number;
      this.keycodes.set(sym, c);
    }
    if (!c) throw new Error(`No X11 keycode for keysym ${sym}`);
    return c;
  }

  private flush() { this.L.XFlush(this.dpy); }

  keyDown(k: KeyDef) { this.L.XTestFakeKeyEvent(this.dpy, this.code(k.x11), 1, 0); this.flush(); }
  keyUp(k: KeyDef) { this.L.XTestFakeKeyEvent(this.dpy, this.code(k.x11), 0, 0); this.flush(); }
  mouseDown(b: MouseButton) { this.L.XTestFakeButtonEvent(this.dpy, BUTTONS[b], 1, 0); this.flush(); }
  mouseUp(b: MouseButton) { this.L.XTestFakeButtonEvent(this.dpy, BUTTONS[b], 0, 0); this.flush(); }
  moveAbs(x: number, y: number) { this.L.XTestFakeMotionEvent(this.dpy, -1, x, y, 0); this.flush(); }
  moveRel(dx: number, dy: number) { this.L.XTestFakeRelativeMotionEvent(this.dpy, dx, dy, 0); this.flush(); }

  scroll(dx: number, dy: number) {
    const tap = (btn: number, n: number) => {
      for (let i = 0; i < n; i++) { this.L.XTestFakeButtonEvent(this.dpy, btn, 1, 0); this.L.XTestFakeButtonEvent(this.dpy, btn, 0, 0); }
    };
    if (dy) tap(dy > 0 ? 5 : 4, Math.abs(dy));
    if (dx) tap(dx > 0 ? 7 : 6, Math.abs(dx));
    this.flush();
  }

  typeChar(ch: string) {
    const cp = ch.codePointAt(0) ?? 32;
    const sym = cp < 0x80 && /[a-z0-9]/i.test(ch) ? ch : `U${cp.toString(16).toUpperCase().padStart(4, '0')}`;
    const kc = this.L.XKeysymToKeycode(this.dpy, this.L.XStringToKeysym(sym)) as number;
    if (!kc) return;
    const upper = /[A-Z]/.test(ch);
    const shift = upper ? this.code('Shift_L') : 0;
    if (shift) this.L.XTestFakeKeyEvent(this.dpy, shift, 1, 0);
    this.L.XTestFakeKeyEvent(this.dpy, kc, 1, 0);
    this.L.XTestFakeKeyEvent(this.dpy, kc, 0, 0);
    if (shift) this.L.XTestFakeKeyEvent(this.dpy, shift, 0, 0);
    this.flush();
  }

  cursorPos() {
    const rr = [0], cr = [0], rx = [0], ry = [0], wx = [0], wy = [0], mask = [0];
    this.L.XQueryPointer(this.dpy, this.root, rr, cr, rx, ry, wx, wy, mask);
    return { x: rx[0], y: ry[0] };
  }

  pixel(x: number, y: number): [number, number, number] | null {
    const b = this.capture(x, y, 1, 1);
    if (!b) return null;
    return [b.data[2], b.data[1], b.data[0]];
  }

  capture(x: number, y: number, w: number, h: number): Bitmap | null {
    const img = this.L.XGetImage(this.dpy, this.root, x, y, w, h, 0xffffffff, 2 /* ZPixmap */);
    if (!img) return null;
    try {
      const info = koffi.decode(img, this.L.XImage) as { data: unknown; bytes_per_line: number; bits_per_pixel: number };
      if (info.bits_per_pixel !== 32) return null;
      const raw = koffi.decode(info.data, 'uint8_t', info.bytes_per_line * h) as number[] | Uint8Array;
      const out = new Uint8Array(w * h * 4);
      for (let row = 0; row < h; row++) {
        for (let col = 0; col < w; col++) {
          const s = row * info.bytes_per_line + col * 4, d = (row * w + col) * 4;
          out[d] = raw[s]; out[d + 1] = raw[s + 1]; out[d + 2] = raw[s + 2]; out[d + 3] = 255;
        }
      }
      this.L.XFree(info.data);
      return { width: w, height: h, data: out };
    } finally {
      this.L.XFree(img);
    }
  }

  virtualScreen() {
    return { x: 0, y: 0, w: this.L.XDisplayWidth(this.dpy, 0) as number, h: this.L.XDisplayHeight(this.dpy, 0) as number };
  }

  foregroundWindow(): WindowInfo | null { return null; }
  activateWindow(): boolean { return false; }

  dispose() {
    if (this.dpy) { this.L.XCloseDisplay(this.dpy); this.dpy = null; }
  }
}
