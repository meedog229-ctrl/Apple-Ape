import { EventEmitter } from 'node:events';
import { uid } from '../../shared/model';
import type { Action, RecorderStatus, Settings } from '../../shared/types';
import type { HookEvent } from './hook';

export interface RecorderEvents {
  status: [RecorderStatus];
  appended: [Action[]];
}

/**
 * Converts the global hook stream into an action list with exact inter-event delays.
 *
 * Details that make recordings clean:
 *  - OS key auto-repeat is collapsed (one Key Down per physical press).
 *  - Mouse moves are sampled (configurable) but the latest position is always flushed before
 *    any click/key so positions stay exact.
 *  - Paused time is excluded from delays.
 *  - Clean-up on stop: orphan Key Ups (keys already held when recording began), the record
 *    hotkey itself, and trailing moves/clicks on the Macrolith window are removed.
 */
export class Recorder extends EventEmitter<RecorderEvents> {
  private status: RecorderStatus = { state: 'idle', countdown: 0, actionCount: 0, startedAt: null };
  private actions: Action[] = [];
  private lastTime: number | null = null;
  private pendingMove: { x: number; y: number; time: number } | null = null;
  private lastMoveTime = -Infinity;
  private downKeys = new Set<string>();
  private countdownTimer: NodeJS.Timeout | null = null;
  private flushTimer: NodeJS.Timeout | null = null;
  private unsent = 0;
  private cfg: Settings['recording'] | null = null;

  constructor(private isOwnWindowPoint: (x: number, y: number) => boolean) {
    super();
  }

  get state() { return this.status.state; }
  getStatus(): RecorderStatus { return { ...this.status, actionCount: this.actions.length }; }
  getActions(): Action[] { return this.actions; }

  start(cfg: Settings['recording'], countdownSec = cfg.countdownSec) {
    if (this.status.state !== 'idle') return;
    this.cfg = cfg;
    this.actions = [];
    this.lastTime = null;
    this.pendingMove = null;
    this.lastMoveTime = -Infinity;
    this.downKeys.clear();
    if (countdownSec > 0) {
      this.setStatus({ state: 'countdown', countdown: countdownSec, startedAt: null });
      this.countdownTimer = setInterval(() => {
        const c = this.status.countdown - 1;
        if (c <= 0) {
          clearInterval(this.countdownTimer!);
          this.countdownTimer = null;
          this.setStatus({ state: 'recording', countdown: 0, startedAt: Date.now() });
        } else this.setStatus({ countdown: c });
      }, 1000);
    } else {
      this.setStatus({ state: 'recording', countdown: 0, startedAt: Date.now() });
    }
  }

  pause() {
    if (this.status.state !== 'recording') return;
    this.flushMove();
    this.setStatus({ state: 'paused' });
  }

  resume() {
    if (this.status.state !== 'paused') return;
    this.lastTime = null; // next event gets no delay for the paused gap
    this.setStatus({ state: 'recording' });
  }

  /** Stop and return the cleaned action list. */
  stop(opts: { viaHotkey?: string[]; viaUi?: boolean } = {}): Action[] {
    if (this.countdownTimer) { clearInterval(this.countdownTimer); this.countdownTimer = null; }
    if (this.status.state === 'idle') return [];
    const out = this.clean(this.actions, opts);
    this.actions = out;
    this.sendAppended(true);
    this.setStatus({ state: 'idle', countdown: 0, startedAt: null });
    return out;
  }

  discard() {
    this.stop();
    this.actions = [];
  }

  handle(ev: HookEvent) {
    if (this.status.state !== 'recording' || !this.cfg) return;
    const cfg = this.cfg;
    switch (ev.kind) {
      case 'move': {
        if (!cfg.recordMouseMove) return;
        if (ev.time - this.lastMoveTime >= cfg.moveSampleMs) {
          this.pendingMove = null;
          this.lastMoveTime = ev.time;
          this.push({ id: uid('a_'), type: 'mouseMove', mode: 'absolute', x: ev.x, y: ev.y }, ev.time);
        } else {
          this.pendingMove = { x: ev.x, y: ev.y, time: ev.time };
        }
        return;
      }
      case 'key': {
        if (ev.down) {
          if (ev.repeat || this.downKeys.has(ev.key)) return;
          this.downKeys.add(ev.key);
        } else {
          if (!this.downKeys.has(ev.key)) return; // key was held before recording started
          this.downKeys.delete(ev.key);
        }
        this.flushMove();
        this.push({ id: uid('a_'), type: ev.down ? 'keyDown' : 'keyUp', key: ev.key }, ev.time);
        return;
      }
      case 'button': {
        if (this.isOwnWindowPoint(ev.x, ev.y)) return;
        const id = `btn:${ev.button}`;
        if (ev.down) this.downKeys.add(id);
        else if (!this.downKeys.has(id)) return;
        else this.downKeys.delete(id);
        this.flushMove();
        const pos = cfg.recordClickPositions ? { x: ev.x, y: ev.y } : {};
        this.push({ id: uid('a_'), type: ev.down ? 'mouseDown' : 'mouseUp', button: ev.button, ...pos }, ev.time);
        return;
      }
      case 'wheel': {
        if (this.isOwnWindowPoint(ev.x, ev.y)) return;
        this.flushMove();
        const last = this.actions[this.actions.length - 1];
        // merge rapid consecutive wheel notches in the same direction (< 30 ms apart)
        if (last && last.type === 'scroll' && this.lastTime !== null && ev.time - this.lastTime < 30 && Math.sign(last.dy) === Math.sign(ev.dy) && Math.sign(last.dx) === Math.sign(ev.dx)) {
          last.dx += ev.dx; last.dy += ev.dy;
          this.lastTime = ev.time;
          return;
        }
        this.push({ id: uid('a_'), type: 'scroll', dx: ev.dx, dy: ev.dy }, ev.time);
        return;
      }
    }
  }

  private flushMove() {
    const p = this.pendingMove;
    if (!p) return;
    this.pendingMove = null;
    this.lastMoveTime = p.time;
    this.push({ id: uid('a_'), type: 'mouseMove', mode: 'absolute', x: p.x, y: p.y }, p.time);
  }

  private push(a: Action, time: number) {
    if (this.lastTime !== null) {
      const gap = Math.round(time - this.lastTime);
      if (gap >= (this.cfg?.minDelayMs ?? 1) && gap > 0) {
        const last = this.actions[this.actions.length - 1];
        if (last && last.type === 'delay') last.ms += gap;
        else { this.actions.push({ id: uid('a_'), type: 'delay', ms: gap }); this.unsent++; }
      }
    }
    this.lastTime = time;
    this.actions.push(a);
    this.unsent++;
    this.status.actionCount = this.actions.length;
    this.sendAppended();
  }

  private sendAppended(force = false) {
    const emitNow = () => {
      this.flushTimer = null;
      if (this.unsent === 0) return;
      const fresh = this.actions.slice(this.actions.length - this.unsent);
      this.unsent = 0;
      this.emit('appended', fresh);
      this.emit('status', this.getStatus());
    };
    if (force) { if (this.flushTimer) clearTimeout(this.flushTimer); emitNow(); return; }
    if (!this.flushTimer) this.flushTimer = setTimeout(emitNow, 120);
  }

  private setStatus(p: Partial<RecorderStatus>) {
    this.status = { ...this.status, ...p };
    this.emit('status', this.getStatus());
  }

  private clean(list: Action[], opts: { viaHotkey?: string[]; viaUi?: boolean }): Action[] {
    let out = list.slice();
    // Remove dangling key downs belonging to the stop hotkey (their ups arrive after stop).
    if (opts.viaHotkey?.length) {
      const hk = new Set(opts.viaHotkey);
      for (let i = out.length - 1; i >= 0; i--) {
        const a = out[i];
        if (a.type === 'keyDown' && hk.has(a.key) && this.downKeys.has(a.key)) { out.splice(i, 1); hk.delete(a.key); }
        if (!hk.size) break;
      }
    }
    // Trim trailing moves/delays (pointer travelling to the Stop button, idle time).
    const trimTail = () => {
      while (out.length) {
        const a = out[out.length - 1];
        if (a.type === 'delay' || (opts.viaUi && a.type === 'mouseMove')) out.pop(); else break;
      }
    };
    trimTail();
    // Leading delay is meaningless.
    while (out.length && out[0].type === 'delay') out.shift();
    // Release anything still held at stop so the macro never leaves keys stuck.
    const stillDown = new Set<string>();
    for (const a of out) {
      if (a.type === 'keyDown') stillDown.add(a.key);
      if (a.type === 'keyUp') stillDown.delete(a.key);
      if (a.type === 'mouseDown') stillDown.add(`btn:${a.button}`);
      if (a.type === 'mouseUp') stillDown.delete(`btn:${a.button}`);
    }
    for (const k of stillDown) {
      if (k.startsWith('btn:')) out.push({ id: uid('a_'), type: 'mouseUp', button: k.slice(4) as never });
      else out.push({ id: uid('a_'), type: 'keyUp', key: k });
    }
    out = out.filter((a) => !(a.type === 'delay' && a.ms <= 0));
    return out;
  }
}
