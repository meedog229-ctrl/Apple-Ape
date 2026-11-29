import type {
  Action, Hotkey, LogEntry, Macro, Profile, RecorderStatus, RunFinished, RunStatus, Settings,
} from './types';

export interface AppInfo {
  version: string;
  platform: string;
  hookAvailable: boolean;
  hookError: string | null;
  backendAvailable: boolean;
  backendError: string | null;
  dataDir: string;
}

export interface FullState {
  info: AppInfo;
  macros: Macro[];
  profiles: Profile[];
  settings: Settings;
  runs: RunStatus[];
  recorder: RecorderStatus;
  recorderActions: Action[];
  logs: LogEntry[];
}

export interface PickResult { x: number; y: number; color: string | null }

export type FinishedEvent = RunFinished & { macroName: string; dryLog?: string[] };

/** The API exposed to the renderer via contextBridge (window.macrolith). */
export interface MacrolithApi {
  getState(): Promise<FullState>;

  saveMacro(m: Macro): Promise<Macro>;
  deleteMacros(ids: string[]): Promise<void>;
  duplicateMacro(id: string): Promise<Macro>;
  exportMacros(ids: string[]): Promise<string | null>;
  importMacros(targetProfileId: string): Promise<{ imported: number; profiles: number } | null>;

  saveProfile(p: Profile): Promise<Profile>;
  deleteProfile(id: string, moveTo: string | null): Promise<void>;
  activateProfile(id: string): Promise<void>;
  exportProfile(id: string): Promise<string | null>;

  saveSettings(s: Settings): Promise<Settings>;

  play(macroId: string, opts?: { dryRun?: boolean }): Promise<string>;
  playDraft(macro: Macro, opts?: { dryRun?: boolean }): Promise<string>;
  stopRun(runId: string): Promise<void>;
  stopAll(): Promise<void>;
  pauseRun(runId: string): Promise<void>;
  resumeRun(runId: string): Promise<void>;

  startRecording(): Promise<void>;
  pauseRecording(): Promise<void>;
  resumeRecording(): Promise<void>;
  stopRecording(): Promise<Action[]>;
  discardRecording(): Promise<void>;

  captureHotkey(): Promise<Hotkey | null>;
  cancelHotkeyCapture(): Promise<void>;

  pickPoint(delaySec: number): Promise<PickResult>;
  captureRegion(r: { x: number; y: number; w: number; h: number }): Promise<string | null>;
  captureAroundCursor(delaySec: number, w: number, h: number): Promise<{ image: string | null; x: number; y: number }>;
  loadImageFile(): Promise<string | null>;
  foregroundWindow(delaySec: number): Promise<{ title: string; process: string } | null>;

  createBackup(): Promise<string | null>;
  restoreBackup(): Promise<boolean>;
  openDataFolder(): Promise<void>;
  openLogsFolder(): Promise<void>;

  windowControl(action: 'minimize' | 'maximize' | 'close'): Promise<void>;

  on<K extends keyof ApiEvents>(event: K, cb: (payload: ApiEvents[K]) => void): () => void;
}

export interface ApiEvents {
  macros: Macro[];
  profiles: Profile[];
  settings: Settings;
  runs: RunStatus[];
  finished: FinishedEvent;
  recorder: RecorderStatus;
  recorderAppended: Action[];
  recorderReset: Action[];
  log: LogEntry;
  navigate: string;
}
