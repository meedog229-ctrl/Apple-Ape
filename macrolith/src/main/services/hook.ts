/**
 * Global input hook (libuiohook via uiohook-napi; low-level hooks on Windows).
 * Normalises raw events, filters out events produced by our own playback, and tracks the
 * physical held state of every key/button.
 */
import { EventEmitter } from 'node:events';
import { KEY_BY_UIO, MODIFIER_IDS, MOUSE_BY_HOOK, type MouseButton } from '../../shared/keys';
import type { SharedInputState } from '../engine/shared';

export type HookEvent =
  | { kind: 'key'; down: boolean; key: string; repeat: boolean; time: number }
  | { kind: 'button'; down: boolean; button: MouseButton; x: number; y: number; time: number }
  | { kind: 'move'; x: number; y: number; time: number }
  | { kind: 'wheel'; dx: number; dy: number; x: number; y: number; time: number };

export interface Modifiers { ctrl: boolean; alt: boolean; shift: boolean; win: boolean }

interface HookEvents { input: [HookEvent]; injected: [HookEvent] }

/* eslint-disable @typescript-eslint/no-explicit-any */
export class GlobalHook extends EventEmitter<HookEvents> {
  private started = false;
  private down = new Set<string>();
  private lastTime = 0;
  error: string | null = null;

  constructor(private shared: SharedInputState, private log: (m: string) => void) {
    super();
  }

  start(): boolean {
    if (this.started) return true;
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { uIOhook, EventType } = require('uiohook-napi') as typeof import('uiohook-napi');
      uIOhook.on('input', (e: any) => this.handle(e, EventType));
      uIOhook.start();
      this.started = true;
      this.log('Global input hook started');
      return true;
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
      this.log(`Global input hook unavailable: ${this.error}`);
      return false;
    }
  }

  stop() {
    if (!this.started) return;
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { uIOhook } = require('uiohook-napi') as typeof import('uiohook-napi');
      uIOhook.stop();
    } catch { /* ignore */ }
    this.started = false;
  }

  get running() { return this.started; }

  modifiers(exclude?: string): Modifiers {
    const has = (a: string, b: string) => (this.down.has(a) && a !== exclude) || (this.down.has(b) && b !== exclude);
    return { ctrl: has('LCtrl', 'RCtrl'), alt: has('LAlt', 'RAlt'), shift: has('LShift', 'RShift'), win: has('LWin', 'RWin') };
  }

  isDown(id: string) { return this.down.has(id); }

  /**
   * Monotonic event time in ms.
   * Windows hook timestamps come from GetTickCount (10–16 ms granularity), so there we use the
   * high-resolution receipt time instead; X11 server timestamps are 1 ms accurate and immune to
   * main-thread jitter, so they are preferred elsewhere.
   */
  private readonly useOsTime = process.platform !== 'win32';
  private time(raw: unknown): number {
    const now = performance.now();
    let t = this.useOsTime && typeof raw === 'number' && raw > 0 ? raw : now;
    if (t < this.lastTime) t = this.lastTime; // OS timestamps can wrap; never go backwards
    this.lastTime = t;
    return t;
  }

  /** Exposed for tests. */
  handle(e: any, ET: { EVENT_KEY_PRESSED: number; EVENT_KEY_RELEASED: number; EVENT_MOUSE_PRESSED: number; EVENT_MOUSE_RELEASED: number; EVENT_MOUSE_MOVED: number; EVENT_MOUSE_WHEEL: number }) {
    const time = this.time(e.time);
    let ev: HookEvent | null = null;
    let slot = -1;
    switch (e.type) {
      case ET.EVENT_KEY_PRESSED:
      case ET.EVENT_KEY_RELEASED: {
        const k = KEY_BY_UIO.get(e.keycode);
        if (!k) return;
        const isDown = e.type === ET.EVENT_KEY_PRESSED;
        slot = k.slot;
        const repeat = isDown && this.down.has(k.id);
        ev = { kind: 'key', down: isDown, key: k.id, repeat, time };
        break;
      }
      case ET.EVENT_MOUSE_PRESSED:
      case ET.EVENT_MOUSE_RELEASED: {
        const b = MOUSE_BY_HOOK.get(Number(e.button));
        if (!b) return;
        slot = b.slot;
        ev = { kind: 'button', down: e.type === ET.EVENT_MOUSE_PRESSED, button: b.id, x: e.x, y: e.y, time };
        break;
      }
      case ET.EVENT_MOUSE_MOVED:
      case 10: // EVENT_MOUSE_DRAGGED (not in the typings)
        ev = { kind: 'move', x: e.x, y: e.y, time };
        break;
      case ET.EVENT_MOUSE_WHEEL: {
        const steps = Math.sign(e.rotation || e.amount || 0) || 0;
        if (!steps) return;
        const horizontal = e.direction === 4;
        ev = { kind: 'wheel', dx: horizontal ? steps : 0, dy: horizontal ? 0 : steps, x: e.x, y: e.y, time };
        break;
      }
      default:
        return;
    }
    if (!ev) return;
    const injected = slot >= 0 && this.shared.consumeInjected(slot);
    if (injected) { this.emit('injected', ev); return; }

    if (ev.kind === 'key') {
      if (ev.down) this.down.add(ev.key); else this.down.delete(ev.key);
      this.shared.setHeld(slot, ev.down);
    } else if (ev.kind === 'button') {
      if (ev.down) this.down.add(ev.button); else this.down.delete(ev.button);
      this.shared.setHeld(slot, ev.down);
    }
    this.emit('input', ev);
  }

  static isModifier(id: string) { return MODIFIER_IDS.has(id); }
}
