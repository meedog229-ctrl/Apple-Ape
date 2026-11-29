import { KEY_BY_ID, MOUSE_BY_ID, type KeyDef, type MouseButton } from '../../shared/keys';
import { hexToRgb } from '../../shared/model';
import type { Action, Condition, Macro, RunFinished } from '../../shared/types';
import type { Bitmap, InputBackend } from './backends/types';
import { StopSignal, TimeoutSignal, type Clock } from './clock';
import { findTemplate } from './vision';

export interface RunOptions {
  speed: number;
  repeatCount: number;
  delayBetweenRepeatsMs: number;
  randomizePercent: number;
  minLoopIterationMs: number;
  releaseHeldOnStop: boolean;
}

export interface InterpreterDeps {
  backend: InputBackend;
  clock: Clock;
  resolveMacro: (id: string) => Macro | undefined;
  /** decoded imageFound templates keyed by data URL */
  templates: Map<string, Bitmap>;
  isPhysicallyHeld: (keyOrButton: string) => boolean;
  /** called right before an event is injected (used to tag events as synthetic for the global hook) */
  onInject?: (slot: number) => void;
  /** held-state change of an injected input (lets the main thread release keys if the worker dies) */
  onHeld?: (slot: number, down: boolean) => void;
  onIteration?: (iteration: number) => void;
  onAction?: (actionId: string) => void;
  random?: () => number;
  log?: (msg: string) => void;
}

class StopMacroSignal extends Error {}

const KEY_TAP_HOLD_MS = 15;
const MAX_LAG_MS = 50;
const MAX_SUBMACRO_DEPTH = 8;
const MOVE_STEP_MS = 8;

export type RunResult = Omit<RunFinished, 'runId' | 'macroId'>;

export class Interpreter {
  private t = 0;
  private executed = 0;
  private heldKeys = new Map<string, KeyDef>();
  private heldButtons = new Set<MouseButton>();
  private stack: string[] = [];
  private rnd: () => number;
  private opts!: RunOptions;

  constructor(private d: InterpreterDeps) {
    this.rnd = d.random ?? Math.random;
  }

  /** Currently held (injected and not yet released) inputs – exposed for tests. */
  held(): string[] {
    return [...this.heldKeys.keys(), ...this.heldButtons];
  }

  run(macro: Macro, opts: RunOptions): RunResult {
    this.opts = opts;
    const { clock } = this.d;
    clock.calibrate?.();
    const start = clock.now();
    this.t = start;
    this.stack = [macro.id];
    let reason: RunResult['reason'] = 'completed';
    let error: string | undefined;
    try {
      for (let i = 0; opts.repeatCount === 0 || i < opts.repeatCount; i++) {
        this.d.onIteration?.(i + 1);
        const iterStart = clock.now();
        this.execList(macro.actions);
        this.loopGuard(iterStart);
        const more = opts.repeatCount === 0 || i + 1 < opts.repeatCount;
        if (more && opts.delayBetweenRepeatsMs > 0) this.delay(opts.delayBetweenRepeatsMs, 0);
      }
    } catch (e) {
      if (e instanceof StopMacroSignal) reason = 'completed';
      else if (e instanceof StopSignal) reason = 'stopped';
      else if (e instanceof TimeoutSignal) reason = 'timeout';
      else { reason = 'error'; error = e instanceof Error ? e.message : String(e); }
    } finally {
      this.releaseAll(reason !== 'completed' ? opts.releaseHeldOnStop : true);
    }
    return { reason, error, actionsExecuted: this.executed, durationMs: clock.now() - start };
  }

  /* ---------------------------------------------------------------- */

  private releaseAll(enabled: boolean) {
    if (!enabled) return;
    const b = this.d.backend;
    for (const k of [...this.heldKeys.values()].reverse()) {
      try { this.inject(k.slot); b.keyUp(k); this.d.onHeld?.(k.slot, false); } catch (e) { this.d.log?.(`release ${k.id} failed: ${String(e)}`); }
    }
    for (const btn of [...this.heldButtons].reverse()) {
      try { const slot = MOUSE_BY_ID.get(btn)!.slot; this.inject(slot); b.mouseUp(btn); this.d.onHeld?.(slot, false); } catch (e) { this.d.log?.(`release ${btn} failed: ${String(e)}`); }
    }
    this.heldKeys.clear();
    this.heldButtons.clear();
  }

  private inject(slot: number) { this.d.onInject?.(slot); }

  private scaled(ms: number): number {
    return ms / this.opts.speed;
  }

  private jitter(ms: number, randomMs: number): number {
    let v = ms;
    if (randomMs > 0) v += (this.rnd() * 2 - 1) * randomMs;
    const pct = this.opts.randomizePercent;
    if (pct > 0) v *= 1 + ((this.rnd() * 2 - 1) * pct) / 100;
    return Math.max(0, v);
  }

  /** Advance the schedule cursor and sleep until it. Keeps absolute timing (no drift). */
  private delay(ms: number, randomMs: number, scale = true) {
    const { clock } = this.d;
    const dur = this.jitter(ms, randomMs);
    this.t += scale ? this.scaled(dur) : dur;
    const now = clock.now();
    if (this.t < now - MAX_LAG_MS) this.t = now; // fell far behind (slow action) → resync, never burst
    clock.sleepUntil(this.t);
  }

  private resync() {
    this.t = this.d.clock.now();
  }

  /** Infinite-loop protection: guarantee every loop iteration takes at least N ms. */
  private loopGuard(iterStart: number) {
    const { clock } = this.d;
    const min = this.opts.minLoopIterationMs;
    if (min > 0 && clock.now() - iterStart < min) {
      this.t = Math.max(this.t, iterStart + min);
      clock.sleepUntil(this.t);
    } else {
      clock.checkpoint();
    }
  }

  private key(id: string): KeyDef {
    const k = KEY_BY_ID.get(id);
    if (!k) throw new Error(`Unknown key "${id}"`);
    return k;
  }

  private keyDown(k: KeyDef) { this.inject(k.slot); this.d.backend.keyDown(k); this.heldKeys.set(k.id, k); this.d.onHeld?.(k.slot, true); }
  private keyUp(k: KeyDef) { this.inject(k.slot); this.d.backend.keyUp(k); this.heldKeys.delete(k.id); this.d.onHeld?.(k.slot, false); }
  private btnDown(b: MouseButton) {
    const slot = MOUSE_BY_ID.get(b)!.slot;
    this.inject(slot); this.d.backend.mouseDown(b); this.heldButtons.add(b); this.d.onHeld?.(slot, true);
  }
  private btnUp(b: MouseButton) {
    const slot = MOUSE_BY_ID.get(b)!.slot;
    this.inject(slot); this.d.backend.mouseUp(b); this.heldButtons.delete(b); this.d.onHeld?.(slot, false);
  }

  private execList(list: Action[]) {
    for (const a of list) {
      if (a.disabled) continue;
      this.exec(a);
    }
  }

  private exec(a: Action) {
    const { backend, clock } = this.d;
    clock.checkpoint();
    this.executed++;
    this.d.onAction?.(a.id);
    switch (a.type) {
      case 'keyDown': this.keyDown(this.key(a.key)); break;
      case 'keyUp': this.keyUp(this.key(a.key)); break;
      case 'keyTap': {
        const k = this.key(a.key);
        this.keyDown(k);
        this.delay(KEY_TAP_HOLD_MS, 0, false);
        this.keyUp(k);
        break;
      }
      case 'mouseDown': case 'mouseUp': case 'mouseClick': {
        if (a.x !== undefined && a.y !== undefined) backend.moveAbs(a.x, a.y);
        if (a.type === 'mouseDown') this.btnDown(a.button);
        else if (a.type === 'mouseUp') this.btnUp(a.button);
        else { this.btnDown(a.button); this.delay(KEY_TAP_HOLD_MS, 0, false); this.btnUp(a.button); }
        break;
      }
      case 'mouseMove': this.move(a.mode, a.x, a.y, a.durationMs ?? 0); break;
      case 'scroll': backend.scroll(a.dx, a.dy); break;
      case 'delay': this.delay(a.ms, a.randomMs ?? 0); break;
      case 'text': {
        for (const ch of a.text) {
          backend.typeChar(ch);
          if (a.charDelayMs) this.delay(a.charDelayMs, 0); else clock.checkpoint();
        }
        break;
      }
      case 'repeat': {
        for (let i = 0; i < a.count; i++) {
          const s = clock.now();
          this.execList(a.children);
          this.loopGuard(s);
        }
        break;
      }
      case 'while': {
        for (let i = 0; i < a.maxIterations && this.evaluate(a.condition); i++) {
          const s = clock.now();
          this.execList(a.children);
          this.loopGuard(s);
        }
        this.resyncIfBehind();
        break;
      }
      case 'if': this.execList(this.evaluate(a.condition) ? a.then : a.else); break;
      case 'waitFor': {
        const deadline = clock.now() + a.timeoutMs;
        for (;;) {
          if (this.evaluate(a.condition)) break;
          if (clock.now() >= deadline) {
            if (a.onTimeout === 'stop') throw new StopMacroSignal();
            break;
          }
          clock.sleepUntil(Math.min(deadline, clock.now() + Math.max(1, a.pollMs)));
        }
        this.resync();
        break;
      }
      case 'runMacro': {
        if (!a.macroId) break;
        if (this.stack.includes(a.macroId)) throw new Error('Run Macro: recursive macro call detected');
        if (this.stack.length >= MAX_SUBMACRO_DEPTH) throw new Error('Run Macro: nesting too deep');
        const sub = this.d.resolveMacro(a.macroId);
        if (!sub) throw new Error('Run Macro: target macro not found');
        this.stack.push(sub.id);
        try { this.execList(sub.actions); } finally { this.stack.pop(); }
        break;
      }
      case 'activateWindow': {
        if (!backend.activateWindow(a.titleContains)) this.d.log?.(`Activate Window: no window matching "${a.titleContains}"`);
        this.resync();
        break;
      }
      case 'stop': throw new StopMacroSignal();
    }
  }

  private resyncIfBehind() {
    const now = this.d.clock.now();
    if (this.t < now) this.t = now;
  }

  private move(mode: 'absolute' | 'relative', x: number, y: number, durationMs: number) {
    const { backend } = this.d;
    const dur = this.scaled(durationMs);
    if (dur < MOVE_STEP_MS) {
      if (mode === 'absolute') backend.moveAbs(x, y); else backend.moveRel(x, y);
      return;
    }
    const steps = Math.max(1, Math.round(dur / MOVE_STEP_MS));
    const stepMs = dur / steps;
    if (mode === 'absolute') {
      const from = backend.cursorPos();
      for (let i = 1; i <= steps; i++) {
        // ease-in-out for natural motion
        const p = i / steps;
        const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
        backend.moveAbs(Math.round(from.x + (x - from.x) * e), Math.round(from.y + (y - from.y) * e));
        if (i < steps) this.delay(stepMs, 0, false);
      }
    } else {
      let sx = 0, sy = 0;
      for (let i = 1; i <= steps; i++) {
        const tx = Math.round((x * i) / steps), ty = Math.round((y * i) / steps);
        if (tx !== sx || ty !== sy) backend.moveRel(tx - sx, ty - sy);
        sx = tx; sy = ty;
        if (i < steps) this.delay(stepMs, 0, false);
      }
    }
  }

  evaluate(c: Condition): boolean {
    const r = this.evalRaw(c);
    return c.negate ? !r : r;
  }

  private evalRaw(c: Condition): boolean {
    const { backend } = this.d;
    switch (c.kind) {
      case 'pixelColor': {
        const px = backend.pixel(c.x, c.y);
        if (!px) return false;
        const [r, g, b] = hexToRgb(c.color);
        return Math.abs(px[0] - r) <= c.tolerance && Math.abs(px[1] - g) <= c.tolerance && Math.abs(px[2] - b) <= c.tolerance;
      }
      case 'imageFound': {
        const tpl = this.d.templates.get(c.image);
        if (!tpl) return false;
        const reg = c.region ?? backend.virtualScreen();
        const hay = backend.capture(reg.x, reg.y, reg.w, reg.h);
        if (!hay) return false;
        const hit = findTemplate(hay, tpl, c.tolerance);
        if (hit && c.moveToMatch) backend.moveAbs(reg.x + hit.x + Math.floor(tpl.width / 2), reg.y + hit.y + Math.floor(tpl.height / 2));
        return !!hit;
      }
      case 'windowActive': {
        const w = backend.foregroundWindow();
        if (!w) return false;
        if (c.titleContains && !w.title.toLowerCase().includes(c.titleContains.toLowerCase())) return false;
        if (c.processName) {
          const want = c.processName.toLowerCase().replace(/\.exe$/, '');
          const have = w.process.toLowerCase().replace(/\.exe$/, '');
          if (want !== have) return false;
        }
        return true;
      }
      case 'keyHeld': return this.d.isPhysicallyHeld(c.key);
      case 'chance': return this.rnd() * 100 < c.percent;
    }
  }
}
