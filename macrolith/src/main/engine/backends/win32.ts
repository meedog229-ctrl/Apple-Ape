/**
 * Windows backend: SendInput / GDI / user32 via koffi (FFI, prebuilt binaries, no compiler needed).
 *
 * Design notes
 *  - Keys are injected as hardware scan codes by default (KEYEVENTF_SCANCODE). Many games read
 *    DirectInput/raw-input scan codes and ignore virtual-key-only events. Extended keys are
 *    detected with MapVirtualKeyW(MAPVK_VK_TO_VSC_EX) so arrows/Insert/etc. map correctly.
 *  - Absolute mouse moves use SendInput (so raw-input consumers see them) and are then corrected
 *    with SetCursorPos if the normalised coordinate rounding landed one pixel off.
 *  - timeBeginPeriod(1) raises the system timer resolution while a macro plays, otherwise
 *    Windows sleeps have ~15.6 ms granularity.
 */
import koffi from 'koffi';
import type { KeyDef, MouseButton } from '../../../shared/keys';
import type { Bitmap, InputBackend, WindowInfo } from './types';

const INPUT_MOUSE = 0;
const INPUT_KEYBOARD = 1;
const KEYEVENTF_EXTENDEDKEY = 0x1;
const KEYEVENTF_KEYUP = 0x2;
const KEYEVENTF_UNICODE = 0x4;
const KEYEVENTF_SCANCODE = 0x8;
const MOUSEEVENTF_MOVE = 0x1;
const MOUSEEVENTF_ABSOLUTE = 0x8000;
const MOUSEEVENTF_VIRTUALDESK = 0x4000;
const MOUSEEVENTF_WHEEL = 0x800;
const MOUSEEVENTF_HWHEEL = 0x1000;
const WHEEL_DELTA = 120;
const SRCCOPY = 0x00cc0020;
const CAPTUREBLT = 0x40000000;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const MAPVK_VK_TO_VSC_EX = 4;
const SM_XVIRTUALSCREEN = 76, SM_YVIRTUALSCREEN = 77, SM_CXVIRTUALSCREEN = 78, SM_CYVIRTUALSCREEN = 79;

const BUTTON_FLAGS: Record<MouseButton, { down: number; up: number; data: number }> = {
  left: { down: 0x2, up: 0x4, data: 0 },
  right: { down: 0x8, up: 0x10, data: 0 },
  middle: { down: 0x20, up: 0x40, data: 0 },
  x1: { down: 0x80, up: 0x100, data: 1 },
  x2: { down: 0x80, up: 0x100, data: 2 },
};

/** Tag placed in dwExtraInfo of every injected event ("MLTH"), useful for debugging with Spy++. */
const EXTRA_INFO = 0x4d4c5448;

let lib: ReturnType<typeof loadLib> | null = null;

function loadLib() {
  const user32 = koffi.load('user32.dll');
  const gdi32 = koffi.load('gdi32.dll');
  const kernel32 = koffi.load('kernel32.dll');
  const winmm = koffi.load('winmm.dll');

  const MOUSEINPUT = koffi.struct({
    dx: 'int32_t', dy: 'int32_t', mouseData: 'uint32_t', dwFlags: 'uint32_t', time: 'uint32_t', dwExtraInfo: 'uintptr_t',
  });
  const KEYBDINPUT = koffi.struct({
    wVk: 'uint16_t', wScan: 'uint16_t', dwFlags: 'uint32_t', time: 'uint32_t', dwExtraInfo: 'uintptr_t',
  });
  const HARDWAREINPUT = koffi.struct({ uMsg: 'uint32_t', wParamL: 'uint16_t', wParamH: 'uint16_t' });
  const INPUT_UNION = koffi.union({ mi: MOUSEINPUT, ki: KEYBDINPUT, hi: HARDWAREINPUT });
  const INPUT = koffi.struct({ type: 'uint32_t', u: INPUT_UNION });
  const POINT = koffi.struct({ x: 'int32_t', y: 'int32_t' });
  const BITMAPINFOHEADER = koffi.struct({
    biSize: 'uint32_t', biWidth: 'int32_t', biHeight: 'int32_t', biPlanes: 'uint16_t', biBitCount: 'uint16_t',
    biCompression: 'uint32_t', biSizeImage: 'uint32_t', biXPelsPerMeter: 'int32_t', biYPelsPerMeter: 'int32_t',
    biClrUsed: 'uint32_t', biClrImportant: 'uint32_t',
  });
  const BITMAPINFO = koffi.struct({ bmiHeader: BITMAPINFOHEADER, bmiColors: koffi.array('uint32_t', 1) });
  // Prototype names must be unique per koffi instance; suffix keeps main thread and workers independent.
  const EnumWindowsProc = koffi.proto(`bool __stdcall ML_EnumWindowsProc_${Math.random().toString(36).slice(2)}(void *hwnd, intptr_t lParam)`);

  const P = koffi.pointer;
  const VOID = 'void *';
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const fn = (l: koffi.IKoffiLib, name: string, ret: any, args: any[]) => l.func('__stdcall', name, ret, args);

  return {
    INPUT_SIZE: koffi.sizeof(INPUT),
    SendInput: fn(user32, 'SendInput', 'uint32_t', ['uint32_t', P(INPUT), 'int']),
    MapVirtualKeyW: fn(user32, 'MapVirtualKeyW', 'uint32_t', ['uint32_t', 'uint32_t']),
    SetCursorPos: fn(user32, 'SetCursorPos', 'bool', ['int', 'int']),
    GetCursorPos: fn(user32, 'GetCursorPos', 'bool', [koffi.out(P(POINT))]),
    GetSystemMetrics: fn(user32, 'GetSystemMetrics', 'int', ['int']),
    GetDC: fn(user32, 'GetDC', VOID, [VOID]),
    ReleaseDC: fn(user32, 'ReleaseDC', 'int', [VOID, VOID]),
    GetForegroundWindow: fn(user32, 'GetForegroundWindow', VOID, []),
    GetWindowTextW: fn(user32, 'GetWindowTextW', 'int', [VOID, VOID, 'int']),
    GetWindowThreadProcessId: fn(user32, 'GetWindowThreadProcessId', 'uint32_t', [VOID, koffi.out(P('uint32_t'))]),
    IsWindowVisible: fn(user32, 'IsWindowVisible', 'bool', [VOID]),
    IsIconic: fn(user32, 'IsIconic', 'bool', [VOID]),
    ShowWindow: fn(user32, 'ShowWindow', 'bool', [VOID, 'int']),
    SetForegroundWindow: fn(user32, 'SetForegroundWindow', 'bool', [VOID]),
    EnumWindows: fn(user32, 'EnumWindows', 'bool', [P(EnumWindowsProc), 'intptr_t']),
    GetPixel: fn(gdi32, 'GetPixel', 'uint32_t', [VOID, 'int', 'int']),
    CreateCompatibleDC: fn(gdi32, 'CreateCompatibleDC', VOID, [VOID]),
    CreateCompatibleBitmap: fn(gdi32, 'CreateCompatibleBitmap', VOID, [VOID, 'int', 'int']),
    SelectObject: fn(gdi32, 'SelectObject', VOID, [VOID, VOID]),
    BitBlt: fn(gdi32, 'BitBlt', 'bool', [VOID, 'int', 'int', 'int', 'int', VOID, 'int', 'int', 'uint32_t']),
    GetDIBits: fn(gdi32, 'GetDIBits', 'int', [VOID, VOID, 'uint32_t', 'uint32_t', VOID, koffi.inout(P(BITMAPINFO)), 'uint32_t']),
    DeleteObject: fn(gdi32, 'DeleteObject', 'bool', [VOID]),
    DeleteDC: fn(gdi32, 'DeleteDC', 'bool', [VOID]),
    OpenProcess: fn(kernel32, 'OpenProcess', VOID, ['uint32_t', 'bool', 'uint32_t']),
    QueryFullProcessImageNameW: fn(kernel32, 'QueryFullProcessImageNameW', 'bool', [VOID, 'uint32_t', VOID, koffi.inout(P('uint32_t'))]),
    CloseHandle: fn(kernel32, 'CloseHandle', 'bool', [VOID]),
    timeBeginPeriod: fn(winmm, 'timeBeginPeriod', 'uint32_t', ['uint32_t']),
    timeEndPeriod: fn(winmm, 'timeEndPeriod', 'uint32_t', ['uint32_t']),
  };
}

function getLib() {
  if (!lib) lib = loadLib();
  return lib;
}

export interface Win32Options {
  useScanCodes: boolean;
}

export class Win32Backend implements InputBackend {
  readonly name = 'win32';
  private L = getLib();
  private precision = false;

  constructor(private opts: Win32Options = { useScanCodes: true }) {}

  private send(input: unknown): void {
    const n = this.L.SendInput(1, input, this.L.INPUT_SIZE);
    if (n !== 1) throw new Error('SendInput was blocked (the target window may be running elevated or input is locked)');
  }

  private key(k: KeyDef, up: boolean): void {
    let wVk = 0, wScan = 0, flags = up ? KEYEVENTF_KEYUP : 0;
    const vsc = this.L.MapVirtualKeyW(k.vk, MAPVK_VK_TO_VSC_EX) as number;
    const prefix = (vsc >> 8) & 0xff;
    if (this.opts.useScanCodes && vsc !== 0 && prefix !== 0xe1) {
      wScan = vsc & 0xff;
      flags |= KEYEVENTF_SCANCODE;
      if (prefix === 0xe0) flags |= KEYEVENTF_EXTENDEDKEY;
    } else {
      wVk = k.vk;
      wScan = vsc & 0xff;
      if (k.ext) flags |= KEYEVENTF_EXTENDEDKEY;
    }
    this.send({ type: INPUT_KEYBOARD, u: { ki: { wVk, wScan, dwFlags: flags, time: 0, dwExtraInfo: EXTRA_INFO } } });
  }

  keyDown(k: KeyDef) { this.key(k, false); }
  keyUp(k: KeyDef) { this.key(k, true); }

  private mouse(dx: number, dy: number, data: number, flags: number) {
    this.send({ type: INPUT_MOUSE, u: { mi: { dx, dy, mouseData: data >>> 0, dwFlags: flags, time: 0, dwExtraInfo: EXTRA_INFO } } });
  }

  mouseDown(b: MouseButton) { const f = BUTTON_FLAGS[b]; this.mouse(0, 0, f.data, f.down); }
  mouseUp(b: MouseButton) { const f = BUTTON_FLAGS[b]; this.mouse(0, 0, f.data, f.up); }

  moveAbs(x: number, y: number) {
    const vs = this.virtualScreen();
    const nx = Math.round(((x - vs.x) * 65535) / Math.max(1, vs.w - 1));
    const ny = Math.round(((y - vs.y) * 65535) / Math.max(1, vs.h - 1));
    this.mouse(nx, ny, 0, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK);
    const p = this.cursorPos();
    if (p.x !== x || p.y !== y) this.L.SetCursorPos(x, y);
  }

  moveRel(dx: number, dy: number) { this.mouse(dx, dy, 0, MOUSEEVENTF_MOVE); }

  scroll(dx: number, dy: number) {
    if (dy) this.mouse(0, 0, (-dy * WHEEL_DELTA) | 0, MOUSEEVENTF_WHEEL);
    if (dx) this.mouse(0, 0, (dx * WHEEL_DELTA) | 0, MOUSEEVENTF_HWHEEL);
  }

  typeChar(ch: string) {
    for (let i = 0; i < ch.length; i++) {
      const unit = ch.charCodeAt(i);
      for (const up of [false, true]) {
        this.send({ type: INPUT_KEYBOARD, u: { ki: { wVk: 0, wScan: unit, dwFlags: KEYEVENTF_UNICODE | (up ? KEYEVENTF_KEYUP : 0), time: 0, dwExtraInfo: EXTRA_INFO } } });
      }
    }
  }

  cursorPos() {
    const p = { x: 0, y: 0 };
    this.L.GetCursorPos(p);
    return { x: p.x, y: p.y };
  }

  pixel(x: number, y: number): [number, number, number] | null {
    const dc = this.L.GetDC(null);
    try {
      const c = this.L.GetPixel(dc, x, y) as number;
      if (c === 0xffffffff) return null;
      return [c & 0xff, (c >> 8) & 0xff, (c >> 16) & 0xff];
    } finally {
      this.L.ReleaseDC(null, dc);
    }
  }

  capture(x: number, y: number, w: number, h: number): Bitmap | null {
    if (w <= 0 || h <= 0) return null;
    const L = this.L;
    const screen = L.GetDC(null);
    const mem = L.CreateCompatibleDC(screen);
    const bmp = L.CreateCompatibleBitmap(screen, w, h);
    const old = L.SelectObject(mem, bmp);
    try {
      if (!L.BitBlt(mem, 0, 0, w, h, screen, x, y, SRCCOPY | CAPTUREBLT)) return null;
      const buf = Buffer.alloc(w * h * 4);
      const bmi = {
        bmiHeader: { biSize: 40, biWidth: w, biHeight: -h, biPlanes: 1, biBitCount: 32, biCompression: 0, biSizeImage: 0, biXPelsPerMeter: 0, biYPelsPerMeter: 0, biClrUsed: 0, biClrImportant: 0 },
        bmiColors: [0],
      };
      const lines = L.GetDIBits(mem, bmp, 0, h, buf, bmi, 0) as number;
      if (lines !== h) return null;
      return { width: w, height: h, data: new Uint8Array(buf.buffer, buf.byteOffset, buf.length) };
    } finally {
      L.SelectObject(mem, old);
      L.DeleteObject(bmp);
      L.DeleteDC(mem);
      L.ReleaseDC(null, screen);
    }
  }

  virtualScreen() {
    const L = this.L;
    return {
      x: L.GetSystemMetrics(SM_XVIRTUALSCREEN) as number,
      y: L.GetSystemMetrics(SM_YVIRTUALSCREEN) as number,
      w: L.GetSystemMetrics(SM_CXVIRTUALSCREEN) as number,
      h: L.GetSystemMetrics(SM_CYVIRTUALSCREEN) as number,
    };
  }

  private windowTitle(hwnd: unknown): string {
    const buf = Buffer.alloc(1024);
    const n = this.L.GetWindowTextW(hwnd, buf, 512) as number;
    return buf.toString('utf16le', 0, n * 2);
  }

  private windowProcess(hwnd: unknown): string {
    const pid = [0];
    this.L.GetWindowThreadProcessId(hwnd, pid);
    if (!pid[0]) return '';
    const h = this.L.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid[0]);
    if (!h) return '';
    try {
      const buf = Buffer.alloc(2048);
      const size = [1024];
      if (!this.L.QueryFullProcessImageNameW(h, 0, buf, size)) return '';
      const full = buf.toString('utf16le', 0, size[0] * 2);
      return full.split('\\').pop() ?? full;
    } finally {
      this.L.CloseHandle(h);
    }
  }

  foregroundWindow(): WindowInfo | null {
    const hwnd = this.L.GetForegroundWindow();
    if (!hwnd) return null;
    return { title: this.windowTitle(hwnd), process: this.windowProcess(hwnd) };
  }

  activateWindow(titleContains: string): boolean {
    const needle = titleContains.toLowerCase();
    if (!needle) return false;
    let target: unknown = null;
    this.L.EnumWindows((hwnd: unknown) => {
      if (this.L.IsWindowVisible(hwnd) && this.windowTitle(hwnd).toLowerCase().includes(needle)) {
        target = hwnd;
        return false;
      }
      return true;
    }, 0);
    if (!target) return false;
    if (this.L.IsIconic(target)) this.L.ShowWindow(target, 9 /* SW_RESTORE */);
    return !!this.L.SetForegroundWindow(target);
  }

  beginHighPrecision() {
    if (!this.precision) { this.L.timeBeginPeriod(1); this.precision = true; }
  }

  endHighPrecision() {
    if (this.precision) { this.L.timeEndPeriod(1); this.precision = false; }
  }

  dispose() { this.endHighPrecision(); }
}
