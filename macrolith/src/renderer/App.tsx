import { useEffect, type ReactNode } from 'react';
import {
  Circle, FolderKanban, LayoutDashboard, Library, Minus, PenSquare, Settings as SettingsIcon, Square, X, Zap,
} from 'lucide-react';
import { formatHotkey } from '../shared/model';
import { api, attempt, useStore, type Page } from './lib/store';
import { Dashboard } from './pages/Dashboard';
import { RecorderPage } from './pages/Recorder';
import { EditorPage } from './pages/Editor';
import { MacrosPage } from './pages/Macros';
import { ProfilesPage } from './pages/Profiles';
import { SettingsPage } from './pages/Settings';

const NAV: { id: Page; label: string; icon: ReactNode }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard size={17} /> },
  { id: 'recorder', label: 'Recorder', icon: <Circle size={17} /> },
  { id: 'editor', label: 'Editor', icon: <PenSquare size={17} /> },
  { id: 'macros', label: 'My Macros', icon: <Library size={17} /> },
  { id: 'profiles', label: 'Profiles', icon: <FolderKanban size={17} /> },
  { id: 'settings', label: 'Settings', icon: <SettingsIcon size={17} /> },
];

function hexToRgbTriplet(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
}

export function App() {
  const { ready, page, go, settings, runs, recorder, profiles, toasts, dismiss, info } = useStore();

  useEffect(() => {
    if (!settings) return;
    document.documentElement.style.setProperty('--accent', hexToRgbTriplet(settings.appearance.accent));
    document.documentElement.classList.toggle('reduce-motion', settings.appearance.reduceMotion);
  }, [settings]);

  if (!ready || !settings) {
    return <div className="flex h-full items-center justify-center text-mute">Loading…</div>;
  }
  const active = profiles.find((p) => p.id === settings.activeProfileId);

  return (
    <div className="flex h-full flex-col">
      {/* Title bar */}
      <div className="drag flex h-10 shrink-0 items-center justify-between border-b border-line bg-panel pl-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-6 w-6 items-center justify-center rounded-md bg-accent text-white shadow-glow"><Zap size={14} strokeWidth={2.5} /></div>
          <span className="text-[13px] font-semibold tracking-tight">Macrolith</span>
          <span className="text-[11px] text-dim">v{info?.version}</span>
        </div>
        <div className="no-drag flex items-center gap-3">
          {recorder.state !== 'idle' && (
            <button onClick={() => go('recorder')} className="flex items-center gap-1.5 rounded-md bg-bad/15 px-2 py-0.5 text-[11px] font-medium text-bad">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-bad" />{recorder.state === 'countdown' ? `Recording in ${recorder.countdown}` : recorder.state === 'paused' ? 'Recording paused' : 'Recording'}
            </button>
          )}
          {runs.length > 0 && (
            <button onClick={() => attempt(() => api().stopAll())} title={`Stop all (${formatHotkey(settings.emergencyStopHotkey)})`}
              className="flex items-center gap-1.5 rounded-md bg-ok/10 px-2 py-0.5 text-[11px] font-medium text-ok hover:bg-bad/15 hover:text-bad">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />{runs.length} running · stop
            </button>
          )}
          <div className="flex">
            {(['minimize', 'maximize', 'close'] as const).map((a) => (
              <button key={a} onClick={() => api().windowControl(a)} aria-label={a}
                className={`flex h-10 w-11 items-center justify-center text-mute transition hover:text-ink ${a === 'close' ? 'hover:bg-bad/80 hover:text-white' : 'hover:bg-panel3'}`}>
                {a === 'minimize' ? <Minus size={15} /> : a === 'maximize' ? <Square size={12} /> : <X size={15} />}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* Sidebar */}
        <nav className="flex w-[212px] shrink-0 flex-col border-r border-line bg-panel px-3 py-4">
          <div className="flex flex-col gap-0.5">
            {NAV.map((n) => (
              <button key={n.id} onClick={() => go(n.id)}
                className={`group relative flex h-9 items-center gap-3 rounded-lg px-3 text-[13px] font-medium transition ${page === n.id ? 'bg-accent/12 text-ink' : 'text-mute hover:bg-panel3 hover:text-ink'}`}
                style={page === n.id ? { background: 'rgb(var(--accent) / 0.12)' } : undefined}>
                {page === n.id && <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r bg-accent" />}
                <span className={page === n.id ? 'text-accent' : ''}>{n.icon}</span>
                {n.label}
                {n.id === 'recorder' && recorder.state !== 'idle' && <span className="ml-auto h-2 w-2 animate-pulse rounded-full bg-bad" />}
              </button>
            ))}
          </div>
          <div className="mt-auto space-y-2">
            <div className="rounded-lg border border-line bg-panel2 p-3">
              <div className="label mb-1">Active profile</div>
              <select className="input h-7 text-xs" value={settings.activeProfileId} onChange={(e) => attempt(() => api().activateProfile(e.target.value))}>
                {profiles.map((p) => <option key={p.id} value={p.id} className="bg-panel2">{p.name}</option>)}
              </select>
              <button onClick={() => attempt(() => api().saveSettings({ ...settings, hotkeysEnabled: !settings.hotkeysEnabled }))}
                className="mt-2 flex w-full items-center justify-between text-[11.5px]">
                <span className="text-mute">Hotkeys</span>
                <span className={settings.hotkeysEnabled ? 'font-medium text-ok' : 'font-medium text-warn'}>{settings.hotkeysEnabled ? 'Enabled' : 'Disabled'}</span>
              </button>
            </div>
            <div className="px-1 text-[10.5px] leading-relaxed text-dim">
              Emergency stop: <span className="text-mute">{formatHotkey(settings.emergencyStopHotkey)}</span>
              {active && <><br />Profile: <span className="text-mute">{active.name}</span></>}
            </div>
          </div>
        </nav>

        {/* Content */}
        <main className="min-w-0 flex-1 overflow-auto">
          {info && (!info.hookAvailable || !info.backendAvailable) && (
            <div className="mx-6 mt-4 rounded-lg border border-warn/30 bg-warn/10 px-4 py-2.5 text-[12.5px] text-warn">
              {!info.hookAvailable && <div>Global input hook unavailable — recording and hotkeys are disabled. ({info.hookError})</div>}
              {!info.backendAvailable && <div>Input playback unavailable on this system — only simulation works. ({info.backendError})</div>}
            </div>
          )}
          <div key={page} className={`animate-in ${page === 'editor' ? 'h-full' : 'mx-auto max-w-[1200px] px-6 py-6'}`}>
            {page === 'dashboard' && <Dashboard />}
            {page === 'recorder' && <RecorderPage />}
            {page === 'editor' && <EditorPage />}
            {page === 'macros' && <MacrosPage />}
            {page === 'profiles' && <ProfilesPage />}
            {page === 'settings' && <SettingsPage />}
          </div>
        </main>
      </div>

      {/* Toasts */}
      <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-80 flex-col gap-2">
        {toasts.map((t) => (
          <div key={t.id} onClick={() => dismiss(t.id)}
            className={`pointer-events-auto animate-in cursor-pointer rounded-lg border px-3.5 py-2.5 text-[12.5px] shadow-xl backdrop-blur ${t.kind === 'error' ? 'border-bad/30 bg-[#2a1416]/95 text-[#fecaca]' : t.kind === 'ok' ? 'border-ok/30 bg-[#0f231b]/95 text-[#bbf7d0]' : 'border-line bg-panel2/95 text-ink'}`}>
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}
