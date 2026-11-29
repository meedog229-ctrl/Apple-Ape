# Keyran feature research & comparison

## How this research was done

* **keyran.net could not be reached from the build environment** (DNS resolution for the host failed), so the
  official site, screenshots and docs could not be read directly.
* The findings below come from public third-party listings of the product: AlternativeTo, FileHorse,
  Softpedia's changelog, SourceForge and Slashdot product pages. Where those sources are thin or
  possibly outdated, that is stated.
* No authentication was bypassed, no binaries were decompiled, and no assets or code were copied.
  Macrolith is an independent implementation with its own design, names, file format and artwork.

Sources: [AlternativeTo – Keyran](https://alternativeto.net/software/keyran/about),
[FileHorse – Keyran](https://www.filehorse.com/download-Keyran),
[Softpedia – Keyran changelog](https://www.softpedia.com/progChangelog/Keyran-Changelog-265771.html),
[SourceForge – Keyran](https://sourceforge.net/software/product/Keyran/),
[Slashdot – Keyran](https://slashdot.org/software/p/Keyran/).

## 1. What Keyran does (publicly observable)

| Area | What the public sources say |
| --- | --- |
| Purpose | Creating and playing macros "on any mouse and keyboard setup", aimed largely at games. |
| Platform | Windows only. |
| Recording | Records macros from keyboard and mouse input ("Macro Recording"). |
| Editing | A GUI macro editor described as having "no memory limitations"; a changelog entry mentions selecting colors with a slider and coordinates in the editor, i.e. it has pixel/color-based steps. |
| Hotkeys | Macros are bound to hotkeys; a changelog fix mentions hotkeys pressed while recording. |
| Background use | Can work while its window is minimized. |
| Library | Claims a database of 5,000+ ready-made macros for popular games, and keys can be earned by contributing macros. |
| Stealth | Advertises an "incognito mode" that hides the program in system processes. |
| Pricing | Freemium with a subscription. SourceForge lists $19 for a 360-day license (may be out of date); FileHorse notes premium features need a subscription. A daily trial is mentioned by one low-quality source. |

## 2. How the major features appear to work

* **Recording** uses a global low-level keyboard/mouse hook and stores each event with its delay.
* **Editing** is a list of steps (key/mouse events and delays) with per-step properties, plus color/coordinate steps.
* **Playback** replays steps with synthesized input, started by a hotkey. Repeat and toggle behavior is typical
  for this category, but the public sources don't describe Keyran's exact modes.
* **Distribution** relies on a hosted macro catalog tied to accounts and subscriptions.

## 3. What Macrolith reproduces (independently)

| Capability | Macrolith implementation |
| --- | --- |
| Record keyboard & mouse | Global hook (libuiohook via `uiohook-napi`): key down/up, button down/up, moves (sampled), wheel, exact OS-timestamp delays, pause/resume, countdown or instant hotkey start. |
| Visual editor | Tree list with nested blocks, inline timeline, properties panel, drag & drop, multi-select, copy/cut/paste/duplicate, undo/redo, keyboard shortcuts, autosave. |
| Action types | Key Down/Up/Press, Type Text, Mouse Down/Up/Click (optionally at a position), Mouse Move (absolute/relative, smooth), Scroll, Delay (± random), Repeat, Loop While, If/Else, Wait For, Run Macro, Activate Window, Stop. |
| Pixel / color steps | Pixel Color condition with tolerance and an on-screen picker. |
| Playback | Play, pause, resume, stop, restart, N repeats or infinite, delay between repeats, speed 0.1–10×, ± % jitter, max-runtime cap. |
| Hotkeys | Global, keyboard and mouse buttons 4/5/middle, modifiers, Press / Toggle / Hold activation, conflict detection, master on/off hotkey. |
| Works minimized | Runs from the system tray; the hook and player don't depend on the window. |
| Organization | Profiles (Gaming / Productivity / Personal / custom), per-profile hotkeys and speed. |
| Sharing | JSON import/export of macros and whole profiles (replaces a hosted catalog). |

## 4. Improvements over the baseline

1. **Precise timing engine.** Playback runs in a dedicated worker thread with an absolute schedule (no drift),
   `Atomics.wait` sleeps plus a sub-millisecond spin, and a 1 ms Windows timer resolution while playing.
   Measured: median per-event error of about 0.02 ms in unit tests, and replayed key gaps within about 1 ms of the
   recording in the end-to-end test.
2. **Instant emergency stop.** Stop wakes the worker immediately (it doesn't wait out the current delay). It is
   always active, even when hotkeys are disabled.
3. **Guaranteed key release.** Every injected key and button is tracked and released on stop, error or timeout.
   If a worker hangs, the main thread force-terminates it and releases whatever it still held.
4. **Self-trigger protection.** Input injected by a macro never fires hotkeys and is never re-recorded, using a
   shared-memory attribution counter that doesn't depend on OS-specific flags.
5. **Game-friendly injection.** Hardware scan codes by default, with correct extended-key handling. Relative mouse
   moves suit raw-input games.
6. **Advanced automation built in.** Image recognition (template matching with tolerance and transparency masks),
   window-aware conditions, wait-until, random chance, sub-macros, and profile auto-switching by focused process.
7. **Safety rails.** Minimum loop-iteration time (so loops can't spin at 100% CPU), max iterations on While loops,
   max-runtime cap per macro, recursion detection for Run Macro, and validated import files.
8. **Clean recordings.** Auto-repeat is collapsed, clicks on Macrolith itself are dropped, the stop-hotkey keys are
   stripped, and held keys get matching releases. Editor tools merge key pairs, remove mouse moves and scale delays.
9. **Simulation mode.** Step through a macro (with live highlighting) without sending any input.
10. **Local-first data.** SQLite storage, atomic saves, automatic rotating backups, backup/restore, and no account.

## Deliberately not implemented

* **Stealth / "incognito" process hiding, anti-cheat evasion, or protected-process manipulation.**
  These are out of scope by design. Macrolith runs as a normal, visible process. Users are responsible for
  following each game's rules.
* **Hosted macro marketplace or subscriptions.** Sharing works through import/export files instead.
