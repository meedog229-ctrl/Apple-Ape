/**
 * Canonical key table.
 *
 * Macros store keys by a stable, human-readable id (e.g. "A", "F6", "LShift").
 * Each entry maps that id to:
 *   - uio:    libuiohook keycode (what the global hook reports; scan-code based)
 *   - vk:     Windows virtual-key code (used with MapVirtualKey to get a scan code for SendInput)
 *   - ext:    true when the Windows scan code needs KEYEVENTF_EXTENDEDKEY
 *   - x11:    X11 keysym name (used by the Linux XTest backend)
 *
 * `slot` is a dense index used by the injected-input filter (SharedArrayBuffer counters).
 */
export interface KeyDef {
  id: string;
  label: string;
  uio: number;
  vk: number;
  ext?: boolean;
  x11: string;
  group: 'letter' | 'digit' | 'function' | 'modifier' | 'navigation' | 'numpad' | 'symbol' | 'system';
  slot: number;
}

type Row = [id: string, label: string, uio: number, vk: number, x11: string, group: KeyDef['group'], ext?: boolean];

const rows: Row[] = [];
// Letters
const letterUio: Record<string, number> = {
  A: 30, B: 48, C: 46, D: 32, E: 18, F: 33, G: 34, H: 35, I: 23, J: 36, K: 37, L: 38, M: 50,
  N: 49, O: 24, P: 25, Q: 16, R: 19, S: 31, T: 20, U: 22, V: 47, W: 17, X: 45, Y: 21, Z: 44,
};
for (const [l, code] of Object.entries(letterUio)) rows.push([l, l, code, l.charCodeAt(0), l.toLowerCase(), 'letter']);
// Digits (top row)
const digitUio = [11, 2, 3, 4, 5, 6, 7, 8, 9, 10];
for (let d = 0; d <= 9; d++) rows.push([`D${d}`, String(d), digitUio[d], 0x30 + d, String(d), 'digit']);
// Function keys
const fUio = [59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 87, 88, 91, 92, 93, 99, 100, 101, 102, 103, 104, 105, 106, 107];
for (let f = 1; f <= 24; f++) rows.push([`F${f}`, `F${f}`, fUio[f - 1], 0x70 + f - 1, `F${f}`, 'function']);

rows.push(
  ['Escape', 'Esc', 1, 0x1b, 'Escape', 'system'],
  ['Tab', 'Tab', 15, 0x09, 'Tab', 'system'],
  ['CapsLock', 'Caps Lock', 58, 0x14, 'Caps_Lock', 'system'],
  ['Space', 'Space', 57, 0x20, 'space', 'system'],
  ['Enter', 'Enter', 28, 0x0d, 'Return', 'system'],
  ['Backspace', 'Backspace', 14, 0x08, 'BackSpace', 'system'],
  ['PrintScreen', 'Print Screen', 3639, 0x2c, 'Print', 'system', true],
  ['ScrollLock', 'Scroll Lock', 70, 0x91, 'Scroll_Lock', 'system'],
  ['Pause', 'Pause', 3653, 0x13, 'Pause', 'system'],
  ['ContextMenu', 'Menu', 3677, 0x5d, 'Menu', 'system', true],

  ['LShift', 'Left Shift', 42, 0xa0, 'Shift_L', 'modifier'],
  ['RShift', 'Right Shift', 54, 0xa1, 'Shift_R', 'modifier'],
  ['LCtrl', 'Left Ctrl', 29, 0xa2, 'Control_L', 'modifier'],
  ['RCtrl', 'Right Ctrl', 3613, 0xa3, 'Control_R', 'modifier', true],
  ['LAlt', 'Left Alt', 56, 0xa4, 'Alt_L', 'modifier'],
  ['RAlt', 'Right Alt', 3640, 0xa5, 'Alt_R', 'modifier', true],
  ['LWin', 'Left Win', 3675, 0x5b, 'Super_L', 'modifier', true],
  ['RWin', 'Right Win', 3676, 0x5c, 'Super_R', 'modifier', true],

  ['Insert', 'Insert', 3666, 0x2d, 'Insert', 'navigation', true],
  ['Delete', 'Delete', 3667, 0x2e, 'Delete', 'navigation', true],
  ['Home', 'Home', 3655, 0x24, 'Home', 'navigation', true],
  ['End', 'End', 3663, 0x23, 'End', 'navigation', true],
  ['PageUp', 'Page Up', 3657, 0x21, 'Prior', 'navigation', true],
  ['PageDown', 'Page Down', 3665, 0x22, 'Next', 'navigation', true],
  ['Up', 'Arrow Up', 57416, 0x26, 'Up', 'navigation', true],
  ['Down', 'Arrow Down', 57424, 0x28, 'Down', 'navigation', true],
  ['Left', 'Arrow Left', 57419, 0x25, 'Left', 'navigation', true],
  ['Right', 'Arrow Right', 57421, 0x27, 'Right', 'navigation', true],

  ['NumLock', 'Num Lock', 69, 0x90, 'Num_Lock', 'numpad', true],
  ['Num0', 'Num 0', 82, 0x60, 'KP_0', 'numpad'],
  ['Num1', 'Num 1', 79, 0x61, 'KP_1', 'numpad'],
  ['Num2', 'Num 2', 80, 0x62, 'KP_2', 'numpad'],
  ['Num3', 'Num 3', 81, 0x63, 'KP_3', 'numpad'],
  ['Num4', 'Num 4', 75, 0x64, 'KP_4', 'numpad'],
  ['Num5', 'Num 5', 76, 0x65, 'KP_5', 'numpad'],
  ['Num6', 'Num 6', 77, 0x66, 'KP_6', 'numpad'],
  ['Num7', 'Num 7', 71, 0x67, 'KP_7', 'numpad'],
  ['Num8', 'Num 8', 72, 0x68, 'KP_8', 'numpad'],
  ['Num9', 'Num 9', 73, 0x69, 'KP_9', 'numpad'],
  ['NumMultiply', 'Num *', 55, 0x6a, 'KP_Multiply', 'numpad'],
  ['NumAdd', 'Num +', 78, 0x6b, 'KP_Add', 'numpad'],
  ['NumSubtract', 'Num -', 74, 0x6d, 'KP_Subtract', 'numpad'],
  ['NumDecimal', 'Num .', 83, 0x6e, 'KP_Decimal', 'numpad'],
  ['NumDivide', 'Num /', 3637, 0x6f, 'KP_Divide', 'numpad', true],
  ['NumEnter', 'Num Enter', 3612, 0x0d, 'KP_Enter', 'numpad', true],

  ['Semicolon', ';', 39, 0xba, 'semicolon', 'symbol'],
  ['Equal', '=', 13, 0xbb, 'equal', 'symbol'],
  ['Comma', ',', 51, 0xbc, 'comma', 'symbol'],
  ['Minus', '-', 12, 0xbd, 'minus', 'symbol'],
  ['Period', '.', 52, 0xbe, 'period', 'symbol'],
  ['Slash', '/', 53, 0xbf, 'slash', 'symbol'],
  ['Backquote', '`', 41, 0xc0, 'grave', 'symbol'],
  ['BracketLeft', '[', 26, 0xdb, 'bracketleft', 'symbol'],
  ['Backslash', '\\', 43, 0xdc, 'backslash', 'symbol'],
  ['BracketRight', ']', 27, 0xdd, 'bracketright', 'symbol'],
  ['Quote', "'", 40, 0xde, 'apostrophe', 'symbol'],
);

export const KEYS: KeyDef[] = rows.map(([id, label, uio, vk, x11, group, ext], i) => ({
  id, label, uio, vk, x11, group, ext: !!ext, slot: i,
}));

export const KEY_BY_ID = new Map(KEYS.map((k) => [k.id, k]));
export const KEY_BY_UIO = new Map(KEYS.map((k) => [k.uio, k]));

/** Mouse buttons. Hook reports 1..5; ids are what macros store. */
export type MouseButton = 'left' | 'right' | 'middle' | 'x1' | 'x2';
export const MOUSE_BUTTONS: { id: MouseButton; label: string; hook: number; slot: number }[] = [
  { id: 'left', label: 'Left', hook: 1, slot: KEYS.length },
  { id: 'right', label: 'Right', hook: 2, slot: KEYS.length + 1 },
  { id: 'middle', label: 'Middle', hook: 3, slot: KEYS.length + 2 },
  { id: 'x1', label: 'Mouse 4', hook: 4, slot: KEYS.length + 3 },
  { id: 'x2', label: 'Mouse 5', hook: 5, slot: KEYS.length + 4 },
];
export const MOUSE_BY_HOOK = new Map(MOUSE_BUTTONS.map((b) => [b.hook, b]));
export const MOUSE_BY_ID = new Map(MOUSE_BUTTONS.map((b) => [b.id, b]));
export const INPUT_SLOT_COUNT = KEYS.length + MOUSE_BUTTONS.length;

export const MODIFIER_IDS = new Set(['LShift', 'RShift', 'LCtrl', 'RCtrl', 'LAlt', 'RAlt', 'LWin', 'RWin']);

export function keyLabel(id: string): string {
  return KEY_BY_ID.get(id)?.label ?? MOUSE_BY_ID.get(id as MouseButton)?.label ?? id;
}

/** Map a browser KeyboardEvent.code to our key id (used in the renderer for manual key entry). */
export function keyIdFromDomCode(code: string): string | undefined {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return 'D' + code.slice(5);
  if (/^F\d{1,2}$/.test(code)) return code;
  if (/^Numpad\d$/.test(code)) return 'Num' + code.slice(6);
  const map: Record<string, string> = {
    Escape: 'Escape', Tab: 'Tab', CapsLock: 'CapsLock', Space: 'Space', Enter: 'Enter', Backspace: 'Backspace',
    PrintScreen: 'PrintScreen', ScrollLock: 'ScrollLock', Pause: 'Pause', ContextMenu: 'ContextMenu',
    ShiftLeft: 'LShift', ShiftRight: 'RShift', ControlLeft: 'LCtrl', ControlRight: 'RCtrl', AltLeft: 'LAlt',
    AltRight: 'RAlt', MetaLeft: 'LWin', MetaRight: 'RWin', Insert: 'Insert', Delete: 'Delete', Home: 'Home',
    End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left',
    ArrowRight: 'Right', NumLock: 'NumLock', NumpadMultiply: 'NumMultiply', NumpadAdd: 'NumAdd',
    NumpadSubtract: 'NumSubtract', NumpadDecimal: 'NumDecimal', NumpadDivide: 'NumDivide', NumpadEnter: 'NumEnter',
    Semicolon: 'Semicolon', Equal: 'Equal', Comma: 'Comma', Minus: 'Minus', Period: 'Period', Slash: 'Slash',
    Backquote: 'Backquote', BracketLeft: 'BracketLeft', Backslash: 'Backslash', BracketRight: 'BracketRight', Quote: 'Quote',
  };
  return map[code];
}
