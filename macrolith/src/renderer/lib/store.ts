import { create } from 'zustand';
import type { AppInfo, FinishedEvent, MacrolithApi } from '../../shared/api';
import type { Action, LogEntry, Macro, Profile, RecorderStatus, RunStatus, Settings } from '../../shared/types';

declare global {
  interface Window { macrolith: MacrolithApi }
}

export const api = (): MacrolithApi => window.macrolith;

export type Page = 'dashboard' | 'recorder' | 'editor' | 'macros' | 'profiles' | 'settings';

export interface Toast { id: number; kind: 'info' | 'ok' | 'error'; text: string }

interface State {
  ready: boolean;
  info: AppInfo | null;
  macros: Macro[];
  profiles: Profile[];
  settings: Settings | null;
  runs: RunStatus[];
  recorder: RecorderStatus;
  recorderActions: Action[];
  logs: LogEntry[];
  lastFinished: FinishedEvent | null;
  page: Page;
  editingId: string | null;
  toasts: Toast[];
  go(page: Page, editingId?: string | null): void;
  toast(text: string, kind?: Toast['kind']): void;
  dismiss(id: number): void;
}

let toastSeq = 1;

export const useStore = create<State>((set, get) => ({
  ready: false,
  info: null,
  macros: [],
  profiles: [],
  settings: null,
  runs: [],
  recorder: { state: 'idle', countdown: 0, actionCount: 0, startedAt: null },
  recorderActions: [],
  logs: [],
  lastFinished: null,
  page: 'dashboard',
  editingId: null,
  toasts: [],
  go: (page, editingId) => set({ page, editingId: editingId === undefined ? get().editingId : editingId }),
  toast: (text, kind = 'info') => {
    const id = toastSeq++;
    set({ toasts: [...get().toasts, { id, kind, text }] });
    setTimeout(() => get().dismiss(id), kind === 'error' ? 6000 : 3200);
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}));

export async function bootstrap() {
  const a = api();
  const s = await a.getState();
  useStore.setState({
    ready: true, info: s.info, macros: s.macros, profiles: s.profiles, settings: s.settings, runs: s.runs,
    recorder: s.recorder, recorderActions: s.recorderActions, logs: s.logs,
  });
  a.on('macros', (macros) => useStore.setState({ macros }));
  a.on('profiles', (profiles) => useStore.setState({ profiles }));
  a.on('settings', (settings) => useStore.setState({ settings }));
  a.on('runs', (runs) => useStore.setState({ runs }));
  a.on('recorder', (recorder) => useStore.setState({ recorder }));
  a.on('recorderAppended', (acts) => useStore.setState({ recorderActions: [...useStore.getState().recorderActions, ...acts] }));
  a.on('recorderReset', (acts) => useStore.setState({ recorderActions: acts }));
  a.on('log', (e) => useStore.setState({ logs: [...useStore.getState().logs.slice(-499), e] }));
  a.on('navigate', (p) => useStore.getState().go(p as Page));
  a.on('finished', (f) => {
    useStore.setState({ lastFinished: f });
    const t = useStore.getState().toast;
    if (f.reason === 'error') t(`${f.macroName} failed: ${f.error}`, 'error');
    else if (f.reason === 'timeout') t(`${f.macroName} hit its max runtime and was stopped`, 'info');
    else if (f.dryLog) t(`Simulation of ${f.macroName} finished: ${f.actionsExecuted} actions`, 'ok');
  });
}

/** Wrap an async API call with an error toast. */
export async function attempt<T>(fn: () => Promise<T>, okMsg?: string): Promise<T | undefined> {
  try {
    const r = await fn();
    if (okMsg) useStore.getState().toast(okMsg, 'ok');
    return r;
  } catch (e) {
    const msg = e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e);
    useStore.getState().toast(msg, 'error');
    return undefined;
  }
}
