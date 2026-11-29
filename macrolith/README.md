# Macrolith

Keyboard and mouse macro automation for Windows. You can record input, edit it in a visual timeline editor,
bind it to global hotkeys and play it back with precise timing. It is useful for games (within each game's
rules) and for repetitive desktop work.

![Editor](docs/screenshots/editor.png)

## Features

* **Recorder.** Captures keys, mouse buttons, wheel and (optionally sampled) movement system-wide, with exact delays.
  Recording can be paused and resumed, and a countdown or global hotkey starts it. Each step appears live as it is
  captured.
* **Editor.** Nested action list with an inline timeline and a properties panel. Supports drag and drop,
  multi-select, copy/cut/paste, duplicate, undo/redo, and bulk tools (scale delays, remove moves, merge key presses,
  wrap in Repeat/If). Changes save automatically.
* **Actions.** Key Down/Up/Press, Type Text, Mouse Down/Up/Click (optionally at a position), absolute or relative
  Mouse Move with smooth glide, Scroll, Delay (± random), Repeat, Loop While, If/Else, Wait For, Run Macro,
  Activate Window, Stop.
* **Conditions.** Pixel color (with picker), image on screen (template capture, tolerance, move-to-match),
  window/process active, key held, random chance. Any condition can be inverted.
* **Playback.** Play, pause, resume, stop. Repeat N times or forever, with a delay between repeats, speed from 0.1× to 10×,
  ± % timing jitter and a max-runtime cap. Several macros can run at once. **Simulate** steps through a macro
  without sending any input.
* **Hotkeys.** Global keyboard and mouse (buttons 4/5, middle) hotkeys with modifiers. Each macro can start on
  **Press**, **Toggle** on and off, or run while **Held**. Conflicting hotkeys are flagged, a master on/off hotkey
  disables them all, and an **emergency stop** (default `Pause`) is always active.
* **Profiles.** Gaming, Productivity, Personal or your own. Each profile has its own hotkeys and a speed multiplier,
  and can switch on automatically when a chosen program is focused.
* **Data.** Stored locally in SQLite with atomic saves. Includes JSON import/export of macros or whole profiles,
  automatic rotating backups, and manual backup/restore.
* **Safety.** Held keys are always released on stop, error or timeout. Loop and recursion guards are built in,
  macros can't trigger their own hotkeys, and imports are validated.

See [docs/FEATURE_COMPARISON.md](docs/FEATURE_COMPARISON.md) for the Keyran research and comparison, and
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for technical details.

## Install (Windows 10/11, x64)

1. Download `Macrolith-Setup-<version>.exe`. CI builds it as the **Macrolith-Setup** artifact of the
   *Macrolith* GitHub Actions workflow, or you can build it yourself (below).
2. Run it. It installs per-user (no administrator rights needed), lets you choose the folder, and creates
   Start-menu and desktop shortcuts.
3. The installer isn't code-signed, so SmartScreen may warn on first launch: choose *More info → Run anyway*.

Macrolith keeps running in the system tray when you close the window. Quit from the tray menu.

> **Elevated windows:** Windows blocks injected input into apps running as administrator unless Macrolith also
> runs as administrator (UIPI). If a macro does nothing in such a window, start Macrolith with *Run as administrator*.
>
> **Games:** many online games forbid automation or use anti-cheat. Macrolith has no stealth or evasion features.
> Check each game's rules before using macros.

## Quick start

1. **Record.** Open *Recorder*, press the red button, switch to your target window during the 3-second countdown,
   perform the actions, then press **Stop** (or use `Ctrl+F9` anywhere to start and stop instantly).
2. **Save & edit.** Name the recording and choose **Save & edit**. Tidy up with *Tools → Merge key presses* or
   *Remove mouse movement*, then adjust delays.
3. **Bind.** In *Macro settings*, click the trigger field, press a key or mouse button, and choose Press, Toggle or Hold.
4. **Use.** Press the hotkey in any application. Press `Pause` to stop everything.

### Editor shortcuts

| Keys | Action |
| --- | --- |
| `Ctrl+C` / `Ctrl+X` / `Ctrl+V` | Copy / cut / paste actions (also between macros) |
| `Ctrl+D` | Duplicate |
| `Del` | Delete |
| `Ctrl+Z` / `Ctrl+Y` | Undo / redo |
| `Alt+↑` / `Alt+↓` | Move selection |
| `↑` / `↓` (+`Shift`) | Change (extend) selection |
| `Ctrl+A` | Select all |
| `Ctrl+S` | Save now |

## Build from source

Requirements: Node.js 22+, npm. No C++ toolchain is needed: native modules ship prebuilt N-API binaries and
SQLite is WebAssembly.

```bash
cd macrolith
npm ci
npm run build        # compile main (tsc) + renderer (vite)
npm start            # run the app
npm run dist:win     # build release/Macrolith-Setup-<version>.exe (run on Windows)
```

Development with hot reload: run `npx vite` in one terminal, then
`npx tsc -p tsconfig.main.json -w` and `MACROLITH_DEV_URL=http://localhost:5173 npx electron .`.

Building the installer on Linux/macOS requires a working Wine. The CI workflow builds it on `windows-latest`.

## Tests

```bash
npm run typecheck
npm test             # unit tests: interpreter, timing, safety, storage, import, recorder, hotkeys, editor ops, vision
npm run build && npm run test:e2e   # end-to-end on the real app with real OS input
```

On Linux, run the end-to-end suite under Xvfb (`xvfb-run -a -s "-screen 0 1600x1000x24" npm run test:e2e`).
It needs `libxtst6` and an XKB keymap (`setxkbmap us`). On Windows it drives the app with `SendInput`. The suite covers recording
accuracy against real key timestamps, playback timing, speed, hotkeys (including self-trigger protection),
disabled hotkeys, emergency stop of an infinite loop, hold mode, key release on stop, pause/resume,
pixel and image conditions, simulation, and persistence across restarts.

## Project layout

```
src/shared     types, key table, model helpers & validation, IPC API contract
src/main       Electron main: app wiring, IPC, tray, services (hook, recorder, hotkeys, SQLite store, logger)
src/main/engine  player (workers), interpreter, clock, vision, backends (win32 / x11 / dry-run)
src/renderer   React UI: pages, components, state store
tests          vitest unit tests        scripts/e2e.cjs   end-to-end suite
build          icons                    docs              comparison, architecture, screenshots
```
