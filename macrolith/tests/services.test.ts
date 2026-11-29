import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/services/db';
import { Recorder } from '../src/main/services/recorder';
import { HotkeyService } from '../src/main/services/hotkeys';
import { GlobalHook, type HookEvent } from '../src/main/services/hook';
import { SharedInputState } from '../src/main/engine/shared';
import { findTemplate } from '../src/main/engine/vision';
import { KEY_BY_ID } from '../src/shared/keys';
import {
  defaultSettings, findHotkeyConflicts, makeExportBundle, newMacro, parseImport, sanitizeMacro, ValidationError,
} from '../src/shared/model';
import { flatten, insertAt, mergeKeyPresses, moveActions, moveBy, removeIds, wrapIn } from '../src/renderer/lib/tree';
import type { Action, Macro } from '../src/shared/types';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ml-test-'));

describe('Store (SQLite)', () => {
  it('seeds profiles, saves and reloads macros and settings', async () => {
    const dir = tmp();
    const file = path.join(dir, 'db.sqlite');
    const s = await Store.open(file);
    expect(s.listProfiles().map((p) => p.name)).toEqual(['Gaming', 'Productivity', 'Personal']);
    const m = newMacro('default', 'Hello');
    m.actions = [{ id: 'a', type: 'keyTap', key: 'A' }];
    s.saveMacro(m);
    s.saveSettings({ ...defaultSettings(), hotkeysEnabled: false });
    s.close();
    const s2 = await Store.open(file);
    expect(s2.getMacro(m.id)?.actions).toEqual(m.actions);
    expect(s2.getSettings().hotkeysEnabled).toBe(false);
    s2.close();
  });

  it('deleting a profile can move its macros', async () => {
    const s = await Store.open(path.join(tmp(), 'db.sqlite'));
    const m = newMacro('personal', 'Mine');
    s.saveMacro(m);
    s.deleteProfile('personal', 'default');
    expect(s.getMacro(m.id)?.profileId).toBe('default');
    expect(s.listProfiles().some((p) => p.id === 'personal')).toBe(false);
    s.close();
  });

  it('backup round trip and rejects garbage', async () => {
    const s = await Store.open(path.join(tmp(), 'db.sqlite'));
    const m = newMacro('default', 'Backup me');
    s.saveMacro(m);
    const bytes = s.exportBytes();
    s.deleteMacro(m.id);
    expect(s.getMacro(m.id)).toBeUndefined();
    s.restoreBytes(bytes);
    expect(s.getMacro(m.id)?.name).toBe('Backup me');
    expect(() => s.restoreBytes(new Uint8Array([1, 2, 3, 4]))).toThrow();
    expect(s.getMacro(m.id)?.name).toBe('Backup me'); // unchanged after failed restore
    s.close();
  });

  it('survives a corrupt database file', async () => {
    const dir = tmp();
    const file = path.join(dir, 'db.sqlite');
    fs.writeFileSync(file, 'this is not sqlite');
    const s = await Store.open(file);
    expect(s.listProfiles().length).toBe(3);
    expect(fs.readdirSync(dir).some((f) => f.includes('.corrupt-'))).toBe(true);
    s.close();
  });
});

describe('Import / export validation', () => {
  it('round-trips an export bundle', () => {
    const m = newMacro('default', 'X');
    m.actions = [{ id: 'r', type: 'repeat', count: 3, children: [{ id: 'k', type: 'keyTap', key: 'Space' }] }];
    const { macros } = parseImport(JSON.stringify(makeExportBundle([m])), 'default');
    expect(macros[0].actions).toEqual(m.actions);
  });

  it('rejects invalid content with a clear error', () => {
    expect(() => parseImport('nope', 'default')).toThrow(ValidationError);
    expect(() => parseImport(JSON.stringify({ format: 'macrolith', macros: [{ actions: [{ type: 'rm -rf' }] }] }), 'default')).toThrow(/unknown action type/);
    expect(() => parseImport(JSON.stringify({ actions: [{ type: 'keyTap', key: 'NotAKey' }] }), 'default')).toThrow(/unknown key/);
  });

  it('clamps out-of-range values', () => {
    const m = sanitizeMacro({ actions: [{ type: 'delay', ms: -50 }, { type: 'repeat', count: 1e12, children: [] }], playback: { speed: 999 } }, 'default');
    expect((m.actions[0] as { ms: number }).ms).toBe(0);
    expect((m.actions[1] as { count: number }).count).toBe(1_000_000);
    expect(m.playback.speed).toBe(10);
  });
});

describe('Recorder', () => {
  const cfg = { ...defaultSettings().recording, countdownSec: 0, moveSampleMs: 20 };
  const key = (k: string, down: boolean, time: number, repeat = false): HookEvent => ({ kind: 'key', key: k, down, time, repeat });

  it('records events with delays, collapses auto-repeat and drops orphan key-ups', () => {
    const r = new Recorder(() => false);
    r.start(cfg, 0);
    r.handle(key('LCtrl', false, 0)); // was held before recording → ignored
    r.handle(key('A', true, 100));
    r.handle(key('A', true, 130, true)); // auto-repeat
    r.handle(key('A', true, 160)); // repeat without flag (some OSes) → still collapsed
    r.handle(key('A', false, 250));
    const out = r.stop();
    expect(out.map((a) => a.type)).toEqual(['keyDown', 'delay', 'keyUp']);
    expect((out[1] as { ms: number }).ms).toBe(150);
  });

  it('samples mouse moves but flushes the latest position before a click', () => {
    const r = new Recorder(() => false);
    r.start({ ...cfg, recordMouseMove: true }, 0);
    r.handle({ kind: 'move', x: 1, y: 1, time: 0 });
    r.handle({ kind: 'move', x: 2, y: 2, time: 5 });
    r.handle({ kind: 'move', x: 3, y: 3, time: 10 });
    r.handle({ kind: 'button', button: 'left', down: true, x: 3, y: 3, time: 12 });
    r.handle({ kind: 'button', button: 'left', down: false, x: 3, y: 3, time: 40 });
    const out = r.stop();
    const moves = out.filter((a) => a.type === 'mouseMove');
    expect(moves).toHaveLength(2);
    expect(moves[1]).toMatchObject({ x: 3, y: 3 });
    expect(out.find((a) => a.type === 'mouseDown')).toMatchObject({ x: 3, y: 3, button: 'left' });
  });

  it('pause excludes paused time; stop releases held keys and strips the hotkey', () => {
    const r = new Recorder(() => false);
    r.start(cfg, 0);
    r.handle(key('W', true, 0));
    r.pause();
    r.handle(key('X', true, 500)); // ignored while paused
    r.resume();
    r.handle(key('D', true, 5000));
    r.handle(key('LCtrl', true, 5100));
    r.handle(key('F9', true, 5150));
    const out = r.stop({ viaHotkey: ['F9', 'LCtrl', 'RCtrl'] });
    expect(out.map((a) => `${a.type}${'key' in a ? ':' + a.key : ''}`)).toEqual(['keyDown:W', 'keyDown:D', 'keyUp:W', 'keyUp:D']);
  });

  it('ignores clicks on the app window', () => {
    const r = new Recorder((x) => x > 100);
    r.start(cfg, 0);
    r.handle({ kind: 'button', button: 'left', down: true, x: 500, y: 5, time: 0 });
    r.handle({ kind: 'button', button: 'left', down: false, x: 500, y: 5, time: 10 });
    expect(r.stop({ viaUi: true })).toEqual([]);
  });
});

describe('Hotkeys', () => {
  function setup(macros: Macro[]) {
    const shared = SharedInputState.create();
    const hook = new GlobalHook(shared, () => {});
    const calls: string[] = [];
    const running = new Set<string>();
    const svc = new HotkeyService(hook, {
      emergencyStop: () => calls.push('emergency'),
      toggleHotkeys: () => calls.push('toggle'),
      toggleRecording: () => calls.push('record'),
      isRunning: (id) => running.has(id),
      start: (m, mode) => { calls.push(`start:${m.id}:${mode}`); running.add(m.id); },
      stop: (id) => { calls.push(`stop:${id}`); running.delete(id); },
    });
    svc.update(defaultSettings(), macros);
    const ET = { EVENT_KEY_PRESSED: 4, EVENT_KEY_RELEASED: 5, EVENT_MOUSE_PRESSED: 7, EVENT_MOUSE_RELEASED: 8, EVENT_MOUSE_MOVED: 9, EVENT_MOUSE_WHEEL: 11 };
    hook.on('input', (e) => svc.handle(e));
    const key = (id: string, down: boolean) => hook.handle({ type: down ? 4 : 5, keycode: KEY_BY_ID.get(id)!.uio, time: 1 }, ET);
    const btn = (b: number, down: boolean) => hook.handle({ type: down ? 7 : 8, button: b, x: 0, y: 0, time: 1 }, ET);
    return { calls, key, btn, svc, shared, running };
  }
  const mk = (id: string, key: string, activation: Macro['activation'], mods: Partial<{ ctrl: boolean }> = {}): Macro =>
    ({ ...newMacro('default', id), id, activation, hotkey: { key, ctrl: !!mods.ctrl, alt: false, shift: false, win: false } });

  it('press / toggle / hold semantics', () => {
    const { calls, key } = setup([mk('p', 'F6', 'press'), mk('t', 'F7', 'toggle'), mk('h', 'F8', 'hold')]);
    key('F6', true); key('F6', false); key('F6', true); // second press ignored while running
    key('F7', true); key('F7', false); key('F7', true); key('F7', false);
    key('F8', true); key('F8', false);
    expect(calls).toEqual(['start:p:once', 'start:t:once', 'stop:t', 'start:h:hold', 'stop:h']);
  });

  it('modifiers must match exactly', () => {
    const { calls, key } = setup([mk('c', 'F6', 'press', { ctrl: true })]);
    key('F6', true); key('F6', false);
    expect(calls).toEqual([]);
    key('RCtrl', true); key('F6', true);
    expect(calls).toEqual(['start:c:once']);
  });

  it('mouse buttons, emergency stop and injected events', () => {
    const { calls, key, btn, shared } = setup([mk('m', 'x1', 'press')]);
    btn(4, true); btn(4, false);
    key('Pause', true);
    shared.markInjected(KEY_BY_ID.get('Pause')!.slot);
    key('Pause', false); key('Pause', true); // injected press is swallowed
    expect(calls).toEqual(['start:m:once', 'emergency']);
  });

  it('capture mode returns the next combo and does not trigger macros', async () => {
    const { calls, key, svc } = setup([mk('p', 'F6', 'press')]);
    const p = svc.capture();
    key('LShift', true); key('F6', true);
    expect(await p).toEqual({ key: 'F6', ctrl: false, alt: false, shift: true, win: false });
    expect(calls).toEqual([]);
  });

  it('conflict detection', () => {
    const s = defaultSettings();
    const c = findHotkeyConflicts([mk('a', 'F6', 'press'), mk('b', 'F6', 'toggle'), mk('c', 'Pause', 'press')], s);
    expect(c.map((x) => x.owners.length)).toEqual([2, 2]);
  });
});

describe('Editor tree operations', () => {
  const a = (id: string): Action => ({ id, type: 'keyTap', key: 'A' });
  const tree = (): Action[] => [a('1'), { id: 'r', type: 'repeat', count: 2, children: [a('2'), a('3')] }, a('4')];

  it('moves into and out of blocks', () => {
    const t = moveActions(tree(), ['1'], { parentId: 'r', slot: 'children' }, 1);
    expect(flatten(t).map((f) => f.action.id)).toEqual(['r', '2', '1', '3', '4']);
    const t2 = moveActions(t, ['3'], { parentId: null, slot: 'children' }, 2);
    expect(flatten(t2).map((f) => f.action.id)).toEqual(['r', '2', '1', '4', '3']);
  });

  it('refuses to drop a block into itself', () => {
    const t = tree();
    expect(moveActions(t, ['r'], { parentId: 'r', slot: 'children' }, 0)).toBe(t);
  });

  it('moveBy, insert, remove, wrap', () => {
    let t = moveBy(tree(), ['4'], -1);
    expect(t.map((x) => x.id)).toEqual(['1', '4', 'r']);
    t = insertAt(t, { parentId: 'r', slot: 'children' }, 0, [a('0')]);
    expect(flatten(t).map((f) => f.action.id)).toEqual(['1', '4', 'r', '0', '2', '3']);
    t = removeIds(t, new Set(['2', '1']));
    expect(flatten(t).map((f) => f.action.id)).toEqual(['4', 'r', '0', '3']);
    const w = wrapIn(t, ['4'], 'repeat')!;
    expect(w.root[0].type).toBe('repeat');
  });

  it('merges key down/up pairs into presses', () => {
    const t: Action[] = [
      { id: 'd', type: 'keyDown', key: 'Q' }, { id: 'w', type: 'delay', ms: 30 }, { id: 'u', type: 'keyUp', key: 'Q' },
      { id: 'w2', type: 'delay', ms: 100 }, { id: 'd2', type: 'keyDown', key: 'E' }, { id: 'w3', type: 'delay', ms: 500 }, { id: 'u2', type: 'keyUp', key: 'E' },
    ];
    expect(mergeKeyPresses(t).map((x) => x.type)).toEqual(['keyTap', 'delay', 'keyDown', 'delay', 'keyUp']);
  });
});

describe('Vision', () => {
  it('finds a template with tolerance and respects transparency', () => {
    const W = 50, H = 40;
    const hay = { width: W, height: H, data: new Uint8Array(W * H * 4).fill(30) };
    const tpl = { width: 4, height: 4, data: new Uint8Array(64) };
    for (let i = 0; i < 16; i++) {
      const v = (i * 37) % 255;
      tpl.data.set([v, 255 - v, 100, i === 5 ? 0 : 255], i * 4); // pixel 5 transparent
      const x = 20 + (i % 4), y = 10 + Math.floor(i / 4);
      hay.data.set([v + 3, 255 - v - 3, 100, 255], (y * W + x) * 4);
    }
    expect(findTemplate(hay, tpl, 5)).toEqual({ x: 20, y: 10 });
    expect(findTemplate(hay, tpl, 1)).toBeNull();
  });
});
