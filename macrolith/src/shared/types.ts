import type { MouseButton } from './keys';

/* ------------------------------------------------------------------ */
/* Conditions (used by If / While / Wait For)                          */
/* ------------------------------------------------------------------ */

export type Condition =
  | { kind: 'pixelColor'; x: number; y: number; color: string; tolerance: number; negate?: boolean }
  | {
      kind: 'imageFound';
      /** PNG data URL of the template */
      image: string;
      /** search region in screen coordinates; null = whole virtual screen */
      region: { x: number; y: number; w: number; h: number } | null;
      /** per-channel tolerance 0..255 */
      tolerance: number;
      /** if found and true, the cursor moves to the centre of the match */
      moveToMatch?: boolean;
      negate?: boolean;
    }
  | { kind: 'windowActive'; titleContains: string; processName: string; negate?: boolean }
  | { kind: 'keyHeld'; key: string; negate?: boolean }
  | { kind: 'chance'; percent: number; negate?: boolean };

export type ConditionKind = Condition['kind'];

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */

interface Base {
  id: string;
  /** disabled actions are skipped during playback */
  disabled?: boolean;
  comment?: string;
}

export type Action =
  | (Base & { type: 'keyDown' | 'keyUp' | 'keyTap'; key: string })
  | (Base & { type: 'mouseDown' | 'mouseUp' | 'mouseClick'; button: MouseButton; x?: number; y?: number })
  | (Base & { type: 'mouseMove'; mode: 'absolute' | 'relative'; x: number; y: number; durationMs?: number })
  | (Base & { type: 'scroll'; dx: number; dy: number })
  | (Base & { type: 'delay'; ms: number; randomMs?: number })
  | (Base & { type: 'text'; text: string; charDelayMs?: number })
  | (Base & { type: 'repeat'; count: number; children: Action[] })
  | (Base & { type: 'while'; condition: Condition; maxIterations: number; children: Action[] })
  | (Base & { type: 'if'; condition: Condition; then: Action[]; else: Action[] })
  | (Base & { type: 'waitFor'; condition: Condition; timeoutMs: number; pollMs: number; onTimeout: 'continue' | 'stop' })
  | (Base & { type: 'runMacro'; macroId: string })
  | (Base & { type: 'activateWindow'; titleContains: string })
  | (Base & { type: 'stop' });

export type ActionType = Action['type'];
export type ActionOf<T extends ActionType> = Extract<Action, { type: T }>;

/* ------------------------------------------------------------------ */
/* Hotkeys                                                             */
/* ------------------------------------------------------------------ */

export interface Hotkey {
  /** key id from KEYS, or mouse button id ("x1", "x2", "middle", ...) */
  key: string;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  win: boolean;
}

export type ActivationMode = 'press' | 'toggle' | 'hold';

/* ------------------------------------------------------------------ */
/* Macro / Profile / Settings                                          */
/* ------------------------------------------------------------------ */

export interface PlaybackSettings {
  /** 0 = infinite */
  repeatCount: number;
  delayBetweenRepeatsMs: number;
  /** 0.1 .. 10 */
  speed: number;
  /** extra +/- % jitter applied to every delay (0 = exact) */
  randomizePercent: number;
  /** 0 = unlimited. Hard safety cap on total run time. */
  maxRuntimeSec: number;
}

export interface Macro {
  id: string;
  profileId: string;
  name: string;
  description: string;
  createdAt: number;
  updatedAt: number;
  lastRunAt: number | null;
  runCount: number;
  hotkey: Hotkey | null;
  hotkeyEnabled: boolean;
  activation: ActivationMode;
  playback: PlaybackSettings;
  actions: Action[];
  color: string;
}

export interface Profile {
  id: string;
  name: string;
  description: string;
  icon: string;
  createdAt: number;
  updatedAt: number;
  /** multiplies every macro's speed within this profile */
  speedMultiplier: number;
  /** comma separated process names (e.g. "game.exe"); when one is focused this profile activates */
  autoActivateProcesses: string;
}

export interface Settings {
  activeProfileId: string;
  hotkeysEnabled: boolean;
  emergencyStopHotkey: Hotkey;
  toggleHotkeysHotkey: Hotkey | null;
  recordHotkey: Hotkey | null;
  recording: {
    recordMouseMove: boolean;
    moveSampleMs: number;
    recordClickPositions: boolean;
    minDelayMs: number;
    countdownSec: number;
  };
  playback: {
    releaseHeldOnStop: boolean;
    highPrecisionTimer: boolean;
    useScanCodes: boolean;
    minLoopIterationMs: number;
    maxConcurrentMacros: number;
  };
  appearance: {
    accent: string;
    reduceMotion: boolean;
    compactLists: boolean;
  };
  startup: {
    launchOnLogin: boolean;
    startMinimized: boolean;
    minimizeToTray: boolean;
  };
  autoBackup: boolean;
}

/* ------------------------------------------------------------------ */
/* Runtime status                                                      */
/* ------------------------------------------------------------------ */

export type RunState = 'running' | 'paused';

export interface RunStatus {
  runId: string;
  macroId: string;
  macroName: string;
  state: RunState;
  iteration: number;
  totalIterations: number;
  startedAt: number;
  currentActionId: string | null;
  dryRun: boolean;
}

export interface RunFinished {
  runId: string;
  macroId: string;
  reason: 'completed' | 'stopped' | 'error' | 'timeout';
  error?: string;
  actionsExecuted: number;
  durationMs: number;
}

export type RecorderState = 'idle' | 'countdown' | 'recording' | 'paused';

export interface RecorderStatus {
  state: RecorderState;
  countdown: number;
  actionCount: number;
  startedAt: number | null;
}

export interface ExportBundle {
  format: 'macrolith';
  version: 1;
  exportedAt: number;
  macros: Macro[];
  profiles?: Profile[];
}

export interface LogEntry {
  ts: number;
  level: 'info' | 'warn' | 'error';
  msg: string;
}
