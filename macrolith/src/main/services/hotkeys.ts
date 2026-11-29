import { EventEmitter } from 'node:events';
import { MODIFIER_IDS } from '../../shared/keys';
import type { Hotkey, Macro, Settings } from '../../shared/types';
import type { GlobalHook, HookEvent } from './hook';

export interface HotkeyActions {
  emergencyStop(): void;
  toggleHotkeys(): void;
  toggleRecording(keys: string[]): void;
  isRunning(macroId: string): boolean;
  start(macro: Macro, mode: 'once' | 'hold'): void;
  stop(macroId: string): void;
}

interface HotkeyEvents { captured: [Hotkey | null]; triggered: [{ macroId: string; action: 'start' | 'stop' }] }

/**
 * Matches global hook events against configured hotkeys.
 * Matching is exact on modifiers (Ctrl+F6 does not fire F6), modifier side is ignored
 * (Left/Right Ctrl are equivalent), auto-repeat never re-triggers.
 */
export class HotkeyService extends EventEmitter<HotkeyEvents> {
  private macros: Macro[] = [];
  private settings!: Settings;
  private capturing = false;
  /** macros started by a held hotkey: key id → macro ids */
  private holdRuns = new Map<string, Set<string>>();

  constructor(private hook: GlobalHook, private act: HotkeyActions) {
    super();
  }

  update(settings: Settings, activeMacros: Macro[]) {
    this.settings = settings;
    this.macros = activeMacros.filter((m) => m.hotkey && m.hotkeyEnabled);
  }

  /** Resolve with the next combination the user presses (Escape cancels). */
  capture(): Promise<Hotkey | null> {
    this.capturing = true;
    return new Promise((resolve) => {
      this.once('captured', (h) => { this.capturing = false; resolve(h); });
    });
  }

  cancelCapture() {
    if (this.capturing) this.emit('captured', null);
  }

  private combo(key: string): Hotkey {
    const m = this.hook.modifiers(key);
    return { key, ...m };
  }

  private matches(h: Hotkey | null, c: Hotkey): boolean {
    return !!h && h.key === c.key && h.ctrl === c.ctrl && h.alt === c.alt && h.shift === c.shift && h.win === c.win;
  }

  handle(ev: HookEvent) {
    if (ev.kind !== 'key' && ev.kind !== 'button') return;
    const key = ev.kind === 'key' ? ev.key : ev.button;

    if (!ev.down) {
      const held = this.holdRuns.get(key);
      if (held) {
        for (const id of held) { this.act.stop(id); this.emit('triggered', { macroId: id, action: 'stop' }); }
        this.holdRuns.delete(key);
      }
      return;
    }
    if (ev.kind === 'key' && ev.repeat) return;

    if (this.capturing) {
      if (ev.kind === 'key' && MODIFIER_IDS.has(key)) return; // wait for the main key
      if (key === 'Escape') { this.emit('captured', null); return; }
      if (ev.kind === 'button' && (key === 'left' || key === 'right')) {
        const c = this.combo(key);
        if (!c.ctrl && !c.alt && !c.shift && !c.win) return; // plain left/right click would be unusable
      }
      this.emit('captured', this.combo(key));
      return;
    }

    const c = this.combo(key);
    const s = this.settings;
    if (!s) return;
    if (this.matches(s.emergencyStopHotkey, c)) { this.act.emergencyStop(); return; }
    if (this.matches(s.toggleHotkeysHotkey, c)) { this.act.toggleHotkeys(); return; }
    if (this.matches(s.recordHotkey, c)) {
      const keys = [c.key];
      if (c.ctrl) keys.push('LCtrl', 'RCtrl');
      if (c.alt) keys.push('LAlt', 'RAlt');
      if (c.shift) keys.push('LShift', 'RShift');
      if (c.win) keys.push('LWin', 'RWin');
      this.act.toggleRecording(keys);
      return;
    }
    if (!s.hotkeysEnabled) return;

    for (const m of this.macros) {
      if (!this.matches(m.hotkey, c)) continue;
      const running = this.act.isRunning(m.id);
      switch (m.activation) {
        case 'press':
          if (!running) { this.act.start(m, 'once'); this.emit('triggered', { macroId: m.id, action: 'start' }); }
          break;
        case 'toggle':
          if (running) { this.act.stop(m.id); this.emit('triggered', { macroId: m.id, action: 'stop' }); }
          else { this.act.start(m, 'once'); this.emit('triggered', { macroId: m.id, action: 'start' }); }
          break;
        case 'hold':
          if (!running) {
            this.act.start(m, 'hold');
            if (!this.holdRuns.has(key)) this.holdRuns.set(key, new Set());
            this.holdRuns.get(key)!.add(m.id);
            this.emit('triggered', { macroId: m.id, action: 'start' });
          }
          break;
      }
    }
  }
}
