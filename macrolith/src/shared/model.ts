import { KEY_BY_ID, MOUSE_BY_ID, keyLabel, type MouseButton } from './keys';
import type {
  Action, ActionType, Condition, ExportBundle, Hotkey, Macro, PlaybackSettings, Profile, Settings,
} from './types';

export function uid(prefix = ''): string {
  const rnd = Math.random().toString(36).slice(2, 10);
  return `${prefix}${Date.now().toString(36)}${rnd}`;
}

export const DEFAULT_PLAYBACK: PlaybackSettings = {
  repeatCount: 1,
  delayBetweenRepeatsMs: 0,
  speed: 1,
  randomizePercent: 0,
  maxRuntimeSec: 0,
};

export const DEFAULT_PROFILE_ID = 'default';

export function defaultSettings(): Settings {
  return {
    activeProfileId: DEFAULT_PROFILE_ID,
    hotkeysEnabled: true,
    emergencyStopHotkey: { key: 'Pause', ctrl: false, alt: false, shift: false, win: false },
    toggleHotkeysHotkey: { key: 'ScrollLock', ctrl: false, alt: false, shift: false, win: false },
    recordHotkey: { key: 'F9', ctrl: true, alt: false, shift: false, win: false },
    recording: { recordMouseMove: true, moveSampleMs: 16, recordClickPositions: true, minDelayMs: 1, countdownSec: 3 },
    playback: {
      releaseHeldOnStop: true, highPrecisionTimer: true, useScanCodes: true, minLoopIterationMs: 1, maxConcurrentMacros: 4,
    },
    appearance: { accent: '#7c5cff', reduceMotion: false, compactLists: false },
    startup: { launchOnLogin: false, startMinimized: false, minimizeToTray: true },
    autoBackup: true,
  };
}

export function newProfile(name: string, id = uid('p_')): Profile {
  const now = Date.now();
  return { id, name, description: '', icon: 'gamepad', createdAt: now, updatedAt: now, speedMultiplier: 1, autoActivateProcesses: '' };
}

export function newMacro(profileId: string, name = 'New macro'): Macro {
  const now = Date.now();
  return {
    id: uid('m_'), profileId, name, description: '', createdAt: now, updatedAt: now, lastRunAt: null, runCount: 0,
    hotkey: null, hotkeyEnabled: true, activation: 'press', playback: { ...DEFAULT_PLAYBACK }, actions: [], color: '#7c5cff',
  };
}

/* ------------------------------------------------------------------ */
/* Action factories                                                    */
/* ------------------------------------------------------------------ */

export function defaultCondition(kind: Condition['kind'] = 'pixelColor'): Condition {
  switch (kind) {
    case 'pixelColor': return { kind, x: 0, y: 0, color: '#ffffff', tolerance: 10 };
    case 'imageFound': return { kind, image: '', region: null, tolerance: 24 };
    case 'windowActive': return { kind, titleContains: '', processName: '' };
    case 'keyHeld': return { kind, key: 'LShift' };
    case 'chance': return { kind, percent: 50 };
  }
}

export function createAction(type: ActionType): Action {
  const id = uid('a_');
  switch (type) {
    case 'keyDown': case 'keyUp': case 'keyTap': return { id, type, key: 'A' };
    case 'mouseDown': case 'mouseUp': case 'mouseClick': return { id, type, button: 'left' };
    case 'mouseMove': return { id, type, mode: 'absolute', x: 0, y: 0, durationMs: 0 };
    case 'scroll': return { id, type, dx: 0, dy: -1 };
    case 'delay': return { id, type, ms: 100, randomMs: 0 };
    case 'text': return { id, type, text: 'Hello', charDelayMs: 10 };
    case 'repeat': return { id, type, count: 2, children: [] };
    case 'while': return { id, type, condition: defaultCondition(), maxIterations: 1000, children: [] };
    case 'if': return { id, type, condition: defaultCondition(), then: [], else: [] };
    case 'waitFor': return { id, type, condition: defaultCondition(), timeoutMs: 10000, pollMs: 50, onTimeout: 'continue' };
    case 'runMacro': return { id, type, macroId: '' };
    case 'activateWindow': return { id, type, titleContains: '' };
    case 'stop': return { id, type };
  }
}

export const ACTION_META: Record<ActionType, { label: string; category: 'Keyboard' | 'Mouse' | 'Timing' | 'Flow' | 'System' }> = {
  keyDown: { label: 'Key Down', category: 'Keyboard' },
  keyUp: { label: 'Key Up', category: 'Keyboard' },
  keyTap: { label: 'Key Press', category: 'Keyboard' },
  text: { label: 'Type Text', category: 'Keyboard' },
  mouseDown: { label: 'Mouse Down', category: 'Mouse' },
  mouseUp: { label: 'Mouse Up', category: 'Mouse' },
  mouseClick: { label: 'Mouse Click', category: 'Mouse' },
  mouseMove: { label: 'Mouse Move', category: 'Mouse' },
  scroll: { label: 'Scroll', category: 'Mouse' },
  delay: { label: 'Delay', category: 'Timing' },
  waitFor: { label: 'Wait For', category: 'Timing' },
  repeat: { label: 'Repeat', category: 'Flow' },
  while: { label: 'Loop While', category: 'Flow' },
  if: { label: 'If / Else', category: 'Flow' },
  runMacro: { label: 'Run Macro', category: 'Flow' },
  stop: { label: 'Stop Macro', category: 'Flow' },
  activateWindow: { label: 'Activate Window', category: 'System' },
};

export function describeCondition(c: Condition): string {
  const not = c.negate ? 'NOT ' : '';
  switch (c.kind) {
    case 'pixelColor': return `${not}pixel (${c.x}, ${c.y}) ≈ ${c.color} ±${c.tolerance}`;
    case 'imageFound': return `${not}image found${c.region ? ` in ${c.region.w}×${c.region.h} @ (${c.region.x}, ${c.region.y})` : ' on screen'}`;
    case 'windowActive': return `${not}window active${c.titleContains ? ` “${c.titleContains}”` : ''}${c.processName ? ` [${c.processName}]` : ''}`;
    case 'keyHeld': return `${not}${keyLabel(c.key)} held`;
    case 'chance': return `${not}${c.percent}% chance`;
  }
}

export function describeAction(a: Action, macroName?: (id: string) => string | undefined): string {
  switch (a.type) {
    case 'keyDown': case 'keyUp': case 'keyTap': return keyLabel(a.key);
    case 'mouseDown': case 'mouseUp': case 'mouseClick':
      return `${MOUSE_BY_ID.get(a.button)?.label ?? a.button}${a.x !== undefined && a.y !== undefined ? ` at (${a.x}, ${a.y})` : ''}`;
    case 'mouseMove': return `${a.mode === 'relative' ? 'by' : 'to'} (${a.x}, ${a.y})${a.durationMs ? ` over ${a.durationMs} ms` : ''}`;
    case 'scroll': return `${a.dy ? `${a.dy > 0 ? 'down' : 'up'} ${Math.abs(a.dy)}` : ''}${a.dx ? ` ${a.dx > 0 ? 'right' : 'left'} ${Math.abs(a.dx)}` : ''}`.trim() || 'none';
    case 'delay': return `${a.ms} ms${a.randomMs ? ` ± ${a.randomMs}` : ''}`;
    case 'text': return `“${a.text.length > 40 ? a.text.slice(0, 40) + '…' : a.text}”`;
    case 'repeat': return `${a.count}× (${a.children.length} actions)`;
    case 'while': return `${describeCondition(a.condition)} (max ${a.maxIterations})`;
    case 'if': return describeCondition(a.condition);
    case 'waitFor': return `${describeCondition(a.condition)} · timeout ${a.timeoutMs} ms`;
    case 'runMacro': return macroName?.(a.macroId) ?? (a.macroId ? 'unknown macro' : 'not set');
    case 'activateWindow': return `“${a.titleContains}”`;
    case 'stop': return 'end playback';
  }
}

/* ------------------------------------------------------------------ */
/* Tree helpers                                                        */
/* ------------------------------------------------------------------ */

/** A container is identified by parent action id (null = root) and slot name. */
export type Slot = 'children' | 'then' | 'else';
export interface ContainerRef { parentId: string | null; slot: Slot }

export function childLists(a: Action): { slot: Slot; list: Action[] }[] {
  if (a.type === 'repeat' || a.type === 'while') return [{ slot: 'children', list: a.children }];
  if (a.type === 'if') return [{ slot: 'then', list: a.then }, { slot: 'else', list: a.else }];
  return [];
}

export function walk(list: Action[], fn: (a: Action, depth: number) => void, depth = 0): void {
  for (const a of list) {
    fn(a, depth);
    for (const c of childLists(a)) walk(c.list, fn, depth + 1);
  }
}

export function countActions(list: Action[]): number {
  let n = 0;
  walk(list, () => n++);
  return n;
}

export function findAction(list: Action[], id: string): Action | undefined {
  let found: Action | undefined;
  walk(list, (a) => { if (a.id === id) found = a; });
  return found;
}

export function getContainer(root: Action[], ref: ContainerRef): Action[] | undefined {
  if (ref.parentId === null) return root;
  const p = findAction(root, ref.parentId);
  if (!p) return undefined;
  return childLists(p).find((c) => c.slot === ref.slot)?.list;
}

export function locate(root: Action[], id: string): { container: Action[]; index: number; ref: ContainerRef } | undefined {
  const idx = root.findIndex((a) => a.id === id);
  if (idx >= 0) return { container: root, index: idx, ref: { parentId: null, slot: 'children' } };
  let result: ReturnType<typeof locate>;
  walk(root, (a) => {
    if (result) return;
    for (const c of childLists(a)) {
      const i = c.list.findIndex((x) => x.id === id);
      if (i >= 0) { result = { container: c.list, index: i, ref: { parentId: a.id, slot: c.slot } }; return; }
    }
  });
  return result;
}

export function cloneWithNewIds<T extends Action>(a: T): T {
  const copy = structuredClone(a) as T;
  walk([copy], (x) => { x.id = uid('a_'); });
  return copy;
}

/** Remove ids (and their subtrees) from the tree. Returns a new tree. */
export function removeActions(root: Action[], ids: Set<string>): Action[] {
  const out: Action[] = [];
  for (const a of root) {
    if (ids.has(a.id)) continue;
    const c = structuredClone(a);
    if (c.type === 'repeat' || c.type === 'while') c.children = removeActions(c.children, ids);
    if (c.type === 'if') { c.then = removeActions(c.then, ids); c.else = removeActions(c.else, ids); }
    out.push(c);
  }
  return out;
}

/** Is `maybeDescendant` inside the subtree of action `ancestorId`? */
export function isDescendant(root: Action[], ancestorId: string, maybeDescendantId: string): boolean {
  const anc = findAction(root, ancestorId);
  if (!anc) return false;
  let hit = false;
  walk(childLists(anc).flatMap((c) => c.list), (a) => { if (a.id === maybeDescendantId) hit = true; });
  return hit;
}

/** Estimated duration (ms) of a sequence at speed 1, without conditions/randomness. */
export function estimateDuration(list: Action[], depthGuard = 0): number {
  if (depthGuard > 32) return 0;
  let t = 0;
  for (const a of list) {
    if (a.disabled) continue;
    switch (a.type) {
      case 'delay': t += a.ms; break;
      case 'mouseMove': t += a.durationMs ?? 0; break;
      case 'text': t += (a.charDelayMs ?? 0) * a.text.length; break;
      case 'repeat': t += a.count * estimateDuration(a.children, depthGuard + 1); break;
      case 'if': t += Math.max(estimateDuration(a.then, depthGuard + 1), estimateDuration(a.else, depthGuard + 1)); break;
      default: break;
    }
  }
  return t;
}

/* ------------------------------------------------------------------ */
/* Hotkeys                                                             */
/* ------------------------------------------------------------------ */

export function formatHotkey(h: Hotkey | null | undefined): string {
  if (!h) return 'None';
  const parts: string[] = [];
  if (h.ctrl) parts.push('Ctrl');
  if (h.alt) parts.push('Alt');
  if (h.shift) parts.push('Shift');
  if (h.win) parts.push('Win');
  parts.push(keyLabel(h.key));
  return parts.join(' + ');
}

export function hotkeysEqual(a: Hotkey | null | undefined, b: Hotkey | null | undefined): boolean {
  if (!a || !b) return false;
  return a.key === b.key && a.ctrl === b.ctrl && a.alt === b.alt && a.shift === b.shift && a.win === b.win;
}

export interface HotkeyConflict { hotkey: Hotkey; owners: string[] }

/** Find conflicts among macros of one profile plus global app hotkeys. */
export function findHotkeyConflicts(macros: Macro[], settings: Settings): HotkeyConflict[] {
  const entries: { hk: Hotkey; owner: string }[] = [];
  entries.push({ hk: settings.emergencyStopHotkey, owner: 'Emergency stop' });
  if (settings.toggleHotkeysHotkey) entries.push({ hk: settings.toggleHotkeysHotkey, owner: 'Toggle hotkeys' });
  if (settings.recordHotkey) entries.push({ hk: settings.recordHotkey, owner: 'Start/stop recording' });
  for (const m of macros) if (m.hotkey && m.hotkeyEnabled) entries.push({ hk: m.hotkey, owner: m.name });
  const out: HotkeyConflict[] = [];
  const seen = new Set<number>();
  for (let i = 0; i < entries.length; i++) {
    if (seen.has(i)) continue;
    const owners = [entries[i].owner];
    for (let j = i + 1; j < entries.length; j++) {
      if (hotkeysEqual(entries[i].hk, entries[j].hk)) { owners.push(entries[j].owner); seen.add(j); }
    }
    if (owners.length > 1) out.push({ hotkey: entries[i].hk, owners });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Validation / sanitisation (used for import and IPC input)           */
/* ------------------------------------------------------------------ */

export class ValidationError extends Error {}

const num = (v: unknown, def: number, min = -1e9, max = 1e9): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : def;
  return Math.min(max, Math.max(min, n));
};
const int = (v: unknown, def: number, min = -1e9, max = 1e9) => Math.round(num(v, def, min, max));
const str = (v: unknown, def = '', maxLen = 10_000): string => (typeof v === 'string' ? v.slice(0, maxLen) : def);
const bool = (v: unknown, def = false): boolean => (typeof v === 'boolean' ? v : def);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const BUTTONS: MouseButton[] = ['left', 'right', 'middle', 'x1', 'x2'];
const validKey = (k: unknown) => typeof k === 'string' && KEY_BY_ID.has(k);

export function sanitizeHotkey(v: unknown): Hotkey | null {
  if (!isObj(v)) return null;
  const key = v.key;
  if (!(validKey(key) || BUTTONS.includes(key as MouseButton))) return null;
  return { key: key as string, ctrl: bool(v.ctrl), alt: bool(v.alt), shift: bool(v.shift), win: bool(v.win) };
}

export function sanitizeCondition(v: unknown): Condition {
  if (!isObj(v)) throw new ValidationError('condition must be an object');
  const negate = bool(v.negate);
  switch (v.kind) {
    case 'pixelColor': {
      const color = str(v.color, '#ffffff', 7);
      if (!/^#[0-9a-fA-F]{6}$/.test(color)) throw new ValidationError(`invalid color ${color}`);
      return { kind: 'pixelColor', x: int(v.x, 0, -100000, 100000), y: int(v.y, 0, -100000, 100000), color, tolerance: int(v.tolerance, 10, 0, 255), negate };
    }
    case 'imageFound': {
      const image = str(v.image, '', 8_000_000);
      if (image && !image.startsWith('data:image/png;base64,')) throw new ValidationError('image must be a PNG data URL');
      const r = isObj(v.region) ? v.region : null;
      return {
        kind: 'imageFound', image, tolerance: int(v.tolerance, 24, 0, 255), moveToMatch: bool(v.moveToMatch), negate,
        region: r ? { x: int(r.x, 0), y: int(r.y, 0), w: int(r.w, 1, 1, 20000), h: int(r.h, 1, 1, 20000) } : null,
      };
    }
    case 'windowActive': return { kind: 'windowActive', titleContains: str(v.titleContains, '', 500), processName: str(v.processName, '', 260), negate };
    case 'keyHeld': {
      if (!(validKey(v.key) || BUTTONS.includes(v.key as MouseButton))) throw new ValidationError(`unknown key ${String(v.key)}`);
      return { kind: 'keyHeld', key: v.key as string, negate };
    }
    case 'chance': return { kind: 'chance', percent: num(v.percent, 50, 0, 100), negate };
    default: throw new ValidationError(`unknown condition kind ${String(v.kind)}`);
  }
}

export function sanitizeActions(v: unknown, depth = 0): Action[] {
  if (!Array.isArray(v)) throw new ValidationError('actions must be an array');
  if (depth > 32) throw new ValidationError('actions nested too deeply');
  return v.map((x) => sanitizeAction(x, depth));
}

export function sanitizeAction(v: unknown, depth = 0): Action {
  if (!isObj(v)) throw new ValidationError('action must be an object');
  const id = typeof v.id === 'string' && v.id.length > 0 && v.id.length < 64 ? v.id : uid('a_');
  const base = { id, disabled: bool(v.disabled) || undefined, comment: v.comment ? str(v.comment, '', 500) : undefined };
  switch (v.type) {
    case 'keyDown': case 'keyUp': case 'keyTap':
      if (!validKey(v.key)) throw new ValidationError(`unknown key ${String(v.key)}`);
      return { ...base, type: v.type, key: v.key as string };
    case 'mouseDown': case 'mouseUp': case 'mouseClick': {
      if (!BUTTONS.includes(v.button as MouseButton)) throw new ValidationError(`unknown mouse button ${String(v.button)}`);
      const hasPos = typeof v.x === 'number' && typeof v.y === 'number';
      return { ...base, type: v.type, button: v.button as MouseButton, ...(hasPos ? { x: int(v.x, 0), y: int(v.y, 0) } : {}) };
    }
    case 'mouseMove':
      return { ...base, type: 'mouseMove', mode: v.mode === 'relative' ? 'relative' : 'absolute', x: int(v.x, 0, -100000, 100000), y: int(v.y, 0, -100000, 100000), durationMs: int(v.durationMs, 0, 0, 60000) };
    case 'scroll': return { ...base, type: 'scroll', dx: int(v.dx, 0, -100, 100), dy: int(v.dy, 0, -100, 100) };
    case 'delay': return { ...base, type: 'delay', ms: num(v.ms, 0, 0, 86_400_000), randomMs: num(v.randomMs, 0, 0, 86_400_000) };
    case 'text': return { ...base, type: 'text', text: str(v.text, '', 100_000), charDelayMs: int(v.charDelayMs, 0, 0, 10000) };
    case 'repeat': return { ...base, type: 'repeat', count: int(v.count, 1, 1, 1_000_000), children: sanitizeActions(v.children ?? [], depth + 1) };
    case 'while': return { ...base, type: 'while', condition: sanitizeCondition(v.condition), maxIterations: int(v.maxIterations, 1000, 1, 10_000_000), children: sanitizeActions(v.children ?? [], depth + 1) };
    case 'if': return { ...base, type: 'if', condition: sanitizeCondition(v.condition), then: sanitizeActions(v.then ?? [], depth + 1), else: sanitizeActions(v.else ?? [], depth + 1) };
    case 'waitFor': return { ...base, type: 'waitFor', condition: sanitizeCondition(v.condition), timeoutMs: int(v.timeoutMs, 10000, 0, 86_400_000), pollMs: int(v.pollMs, 50, 1, 60000), onTimeout: v.onTimeout === 'stop' ? 'stop' : 'continue' };
    case 'runMacro': return { ...base, type: 'runMacro', macroId: str(v.macroId, '', 64) };
    case 'activateWindow': return { ...base, type: 'activateWindow', titleContains: str(v.titleContains, '', 500) };
    case 'stop': return { ...base, type: 'stop' };
    default: throw new ValidationError(`unknown action type ${String(v.type)}`);
  }
}

export function sanitizePlayback(v: unknown): PlaybackSettings {
  const o = isObj(v) ? v : {};
  return {
    repeatCount: int(o.repeatCount, 1, 0, 1_000_000),
    delayBetweenRepeatsMs: num(o.delayBetweenRepeatsMs, 0, 0, 86_400_000),
    speed: num(o.speed, 1, 0.1, 10),
    randomizePercent: num(o.randomizePercent, 0, 0, 100),
    maxRuntimeSec: int(o.maxRuntimeSec, 0, 0, 7 * 86400),
  };
}

export function sanitizeMacro(v: unknown, fallbackProfileId: string): Macro {
  if (!isObj(v)) throw new ValidationError('macro must be an object');
  const now = Date.now();
  const color = str(v.color, '#7c5cff', 7);
  return {
    id: typeof v.id === 'string' && v.id.length > 0 && v.id.length < 64 ? v.id : uid('m_'),
    profileId: typeof v.profileId === 'string' && v.profileId ? v.profileId : fallbackProfileId,
    name: str(v.name, 'Imported macro', 120).trim() || 'Untitled macro',
    description: str(v.description, '', 2000),
    createdAt: int(v.createdAt, now, 0),
    updatedAt: int(v.updatedAt, now, 0),
    lastRunAt: typeof v.lastRunAt === 'number' ? v.lastRunAt : null,
    runCount: int(v.runCount, 0, 0),
    hotkey: sanitizeHotkey(v.hotkey),
    hotkeyEnabled: bool(v.hotkeyEnabled, true),
    activation: v.activation === 'toggle' || v.activation === 'hold' ? v.activation : 'press',
    playback: sanitizePlayback(v.playback),
    actions: sanitizeActions(v.actions ?? []),
    color: /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#7c5cff',
  };
}

export function sanitizeProfile(v: unknown): Profile {
  if (!isObj(v)) throw new ValidationError('profile must be an object');
  const now = Date.now();
  return {
    id: typeof v.id === 'string' && v.id.length > 0 && v.id.length < 64 ? v.id : uid('p_'),
    name: str(v.name, 'Profile', 80).trim() || 'Profile',
    description: str(v.description, '', 1000),
    icon: str(v.icon, 'gamepad', 32),
    createdAt: int(v.createdAt, now, 0),
    updatedAt: int(v.updatedAt, now, 0),
    speedMultiplier: num(v.speedMultiplier, 1, 0.1, 10),
    autoActivateProcesses: str(v.autoActivateProcesses, '', 1000),
  };
}

export function sanitizeSettings(v: unknown): Settings {
  const d = defaultSettings();
  if (!isObj(v)) return d;
  const r = isObj(v.recording) ? v.recording : {};
  const p = isObj(v.playback) ? v.playback : {};
  const a = isObj(v.appearance) ? v.appearance : {};
  const s = isObj(v.startup) ? v.startup : {};
  const accent = str(a.accent, d.appearance.accent, 7);
  return {
    activeProfileId: str(v.activeProfileId, d.activeProfileId, 64) || d.activeProfileId,
    hotkeysEnabled: bool(v.hotkeysEnabled, d.hotkeysEnabled),
    emergencyStopHotkey: sanitizeHotkey(v.emergencyStopHotkey) ?? d.emergencyStopHotkey,
    toggleHotkeysHotkey: v.toggleHotkeysHotkey === null ? null : sanitizeHotkey(v.toggleHotkeysHotkey) ?? d.toggleHotkeysHotkey,
    recordHotkey: v.recordHotkey === null ? null : sanitizeHotkey(v.recordHotkey) ?? d.recordHotkey,
    recording: {
      recordMouseMove: bool(r.recordMouseMove, d.recording.recordMouseMove),
      moveSampleMs: int(r.moveSampleMs, d.recording.moveSampleMs, 1, 1000),
      recordClickPositions: bool(r.recordClickPositions, d.recording.recordClickPositions),
      minDelayMs: int(r.minDelayMs, d.recording.minDelayMs, 0, 1000),
      countdownSec: int(r.countdownSec, d.recording.countdownSec, 0, 10),
    },
    playback: {
      releaseHeldOnStop: bool(p.releaseHeldOnStop, d.playback.releaseHeldOnStop),
      highPrecisionTimer: bool(p.highPrecisionTimer, d.playback.highPrecisionTimer),
      useScanCodes: bool(p.useScanCodes, d.playback.useScanCodes),
      minLoopIterationMs: num(p.minLoopIterationMs, d.playback.minLoopIterationMs, 0.1, 1000),
      maxConcurrentMacros: int(p.maxConcurrentMacros, d.playback.maxConcurrentMacros, 1, 16),
    },
    appearance: {
      accent: /^#[0-9a-fA-F]{6}$/.test(accent) ? accent : d.appearance.accent,
      reduceMotion: bool(a.reduceMotion, d.appearance.reduceMotion),
      compactLists: bool(a.compactLists, d.appearance.compactLists),
    },
    startup: {
      launchOnLogin: bool(s.launchOnLogin, d.startup.launchOnLogin),
      startMinimized: bool(s.startMinimized, d.startup.startMinimized),
      minimizeToTray: bool(s.minimizeToTray, d.startup.minimizeToTray),
    },
    autoBackup: bool(v.autoBackup, d.autoBackup),
  };
}

/** Parse an import file. Accepts our bundle format, a bare macro, or an array of macros. */
export function parseImport(json: string, fallbackProfileId: string): { macros: Macro[]; profiles: Profile[] } {
  let data: unknown;
  try { data = JSON.parse(json); } catch { throw new ValidationError('File is not valid JSON'); }
  let rawMacros: unknown[] = [];
  let rawProfiles: unknown[] = [];
  if (Array.isArray(data)) rawMacros = data;
  else if (isObj(data) && data.format === 'macrolith') {
    rawMacros = Array.isArray(data.macros) ? data.macros : [];
    rawProfiles = Array.isArray(data.profiles) ? data.profiles : [];
  } else if (isObj(data) && Array.isArray(data.actions)) rawMacros = [data];
  else throw new ValidationError('Unrecognised file format');
  if (rawMacros.length > 10_000) throw new ValidationError('Too many macros in file');
  return { macros: rawMacros.map((m) => sanitizeMacro(m, fallbackProfileId)), profiles: rawProfiles.map(sanitizeProfile) };
}

export function makeExportBundle(macros: Macro[], profiles?: Profile[]): ExportBundle {
  return { format: 'macrolith', version: 1, exportedAt: Date.now(), macros, ...(profiles ? { profiles } : {}) };
}

export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function rgbToHex(r: number, g: number, b: number): string {
  return '#' + [r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('');
}
