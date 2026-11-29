# Macrolith architecture

```
┌──────────────────────── Electron main process ────────────────────────┐
│                                                                        │
│  GlobalHook (uiohook-napi) ──► HotkeyService ──► Player ──┐            │
│        │  normalise, track held keys,           (start/stop/pause)     │
│        │  drop self-injected events                        │           │
│        └──────────► Recorder                               ▼           │
│                                                  worker_threads (1/run)│
│  Store (sql.js SQLite) ◄── IPC handlers ──►          Interpreter        │
│  Logger · Tray · Window · profile watcher            AtomicClock        │
│                                                      InputBackend       │
│                                                      (Win32 / X11)      │
└────────────▲──────────────────────────────────────────────────────────┘
             │ contextBridge (typed MacrolithApi)
┌────────────┴──────── Renderer (React + Tailwind + zustand) ─────────────┐
│ Dashboard · Recorder · Editor · My Macros · Profiles · Settings         │
└─────────────────────────────────────────────────────────────────────────┘
```

## Technology choices

| Concern | Choice | Why |
| --- | --- | --- |
| Shell | Electron 45 | Mature Windows support, tray, global background operation, and Node APIs in the main process. |
| UI | React 19, TypeScript, Tailwind 3, zustand, lucide icons | Fast iteration and a polished dark UI. |
| Global input hook | `uiohook-napi` (libuiohook) | Low-level keyboard/mouse hooks on Windows, ships N-API prebuilds (no compiler, no Electron-ABI rebuild), and sees mouse buttons 4/5. |
| Input injection & screen | `koffi` FFI → `user32`/`gdi32`/`kernel32`/`winmm` | Direct `SendInput`, `MapVirtualKeyW`, `GetPixel`, `BitBlt`/`GetDIBits`, `timeBeginPeriod` with no native build step. Prebuilt for win32 x64/arm64. |
| Database | SQLite via `sql.js` (WebAssembly) | Real SQLite with zero native ABI risk. Data is small, so it lives in memory and is saved atomically (temp file + rename), debounced 300 ms. |
| Tests | Vitest (unit) + Playwright-driven Electron end-to-end tests | The e2e suite uses real OS input (XTest on Linux, SendInput on Windows). |
| Installer | electron-builder → NSIS (per-user, no admin, custom dir) | Standard Windows installer with uninstaller and shortcuts. |

## Playback engine

* **One worker thread per run** (`src/main/engine/worker.ts`). Injection, screen capture and sleeping happen
  off the main thread, so the global hook, which must answer the OS quickly, never stalls.
* **Interpreter** (`interpreter.ts`) is synchronous and platform-agnostic. It is given an `InputBackend` and a `Clock`.
  The same code runs in unit tests against a mock backend and a virtual clock, which makes them deterministic.
* **Timing.** A schedule cursor `t` advances by each delay ÷ speed, and the worker sleeps until the absolute time `t`.
  Slow actions such as image search are absorbed by the next delay instead of accumulating drift. If the run falls
  more than 50 ms behind, it resyncs rather than bursting.
* **AtomicClock.** `Atomics.wait` on a shared control word sleeps until about 1 ms before the target, then spins.
  Writing STOP or PAUSE to the word plus `Atomics.notify` wakes the worker instantly. Pause time is excluded
  from the schedule.
* **Safety.** Held inputs are tracked and released in `finally`. A per-run shared array mirrors held slots, so if
  a worker must be terminated (after 2 s without responding to stop), the main thread releases them.
  `minLoopIterationMs` throttles empty loops. While loops have `maxIterations`. Run Macro has recursion and
  depth guards. `maxRuntimeSec` caps a run.

## Self-injection filtering

`SharedInputState` (SharedArrayBuffer) holds a counter and a timestamp per key and button slot. Just before
injecting, the worker increments the slot. When the hook sees an event for a slot with a pending count less than
250 ms old, it consumes the count and treats the event as synthetic, so it is not recorded and doesn't trigger
hotkeys. The same buffers carry the physical held state used by the "Key held" condition.

## Data model

* `Macro { id, profileId, name, description, hotkey, hotkeyEnabled, activation, playback, actions[], color, stats }`
* `Action` is a tagged union, and blocks nest (`repeat.children`, `while.children`, `if.then/else`).
* Every value that crosses IPC or comes from an import file is sanitized (`src/shared/model.ts`):
  unknown types are rejected, and numbers are clamped.
* Export format: `{ "format": "macrolith", "version": 1, "macros": [...], "profiles"?: [...] }`.

## Data location (Windows)

`%APPDATA%\Macrolith\`: `macrolith.db` (SQLite), `backups\auto-*.mlbak` (last 10, one per start), `logs\macrolith.log`.

## Extending

* **New action:** add it to the `Action` union (`types.ts`), then add `createAction`, `ACTION_META`, `describeAction`,
  `sanitizeAction` (`model.ts`), a case in `Interpreter.exec`, and a properties form (`Properties.tsx`).
* **New condition:** add it to `Condition`, then add `defaultCondition`, `sanitizeCondition`, `Interpreter.evalRaw`,
  and `ConditionEditor`.
* **New platform:** implement `InputBackend` and register it in `backends/index.ts`.
