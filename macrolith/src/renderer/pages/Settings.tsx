import { useMemo, useState, type ReactNode } from 'react';
import { Archive, FolderOpen, Keyboard, Monitor, Palette, Play, Power, ScrollText, Circle, RotateCcw } from 'lucide-react';
import { defaultSettings, findHotkeyConflicts, formatHotkey, hotkeysEqual } from '../../shared/model';
import type { Hotkey, Settings } from '../../shared/types';
import { HotkeyInput } from '../components/inputs';
import { Button, Card, Field, NumberInput, PageHeader, Toggle, useConfirm } from '../components/ui';
import { api, attempt, useStore } from '../lib/store';

type Section = 'hotkeys' | 'playback' | 'recording' | 'appearance' | 'startup' | 'data' | 'logs';
const SECTIONS: { id: Section; label: string; icon: ReactNode }[] = [
  { id: 'hotkeys', label: 'Global hotkeys', icon: <Keyboard size={15} /> },
  { id: 'playback', label: 'Playback', icon: <Play size={15} /> },
  { id: 'recording', label: 'Recording', icon: <Circle size={15} /> },
  { id: 'appearance', label: 'Appearance', icon: <Palette size={15} /> },
  { id: 'startup', label: 'Startup', icon: <Power size={15} /> },
  { id: 'data', label: 'Data & backup', icon: <Archive size={15} /> },
  { id: 'logs', label: 'Logs', icon: <ScrollText size={15} /> },
];

const ACCENTS = ['#7c5cff', '#3b82f6', '#06b6d4', '#10b981', '#f59e0b', '#ef4444', '#ec4899'];

export function SettingsPage() {
  const { settings, macros, info, logs } = useStore();
  const [section, setSection] = useState<Section>('hotkeys');
  const { confirm, node } = useConfirm();
  const save = (s: Settings) => attempt(() => api().saveSettings(s));

  const conflicts = useMemo(() => {
    if (!settings) return [];
    return findHotkeyConflicts(macros.filter((m) => m.profileId === settings.activeProfileId), settings);
  }, [macros, settings]);
  if (!settings) return null;
  const conflictFor = (h: Hotkey | null, self: string) => {
    const c = conflicts.find((x) => hotkeysEqual(x.hotkey, h));
    return c ? c.owners.filter((o) => o !== self).join(', ') : null;
  };
  const pb = settings.playback, rec = settings.recording, ap = settings.appearance, st = settings.startup;

  return (
    <>
      {node}
      <PageHeader title="Settings" subtitle="Preferences are saved instantly" />
      <div className="grid grid-cols-[200px_1fr] gap-5">
        <div className="flex flex-col gap-0.5">
          {SECTIONS.map((s) => (
            <button key={s.id} onClick={() => setSection(s.id)} className={`flex h-9 items-center gap-2.5 rounded-lg px-3 text-[13px] transition ${section === s.id ? 'bg-panel3 text-ink' : 'text-mute hover:bg-panel2 hover:text-ink'}`}>
              {s.icon}{s.label}
            </button>
          ))}
        </div>

        <div className="space-y-4">
          {section === 'hotkeys' && (
            <Card title="Global hotkeys">
              <div className="grid grid-cols-2 gap-5">
                <Field label="Emergency stop" hint="Always active, even when hotkeys are disabled. Stops every macro and releases held keys.">
                  <HotkeyInput value={settings.emergencyStopHotkey} allowClear={false} conflict={conflictFor(settings.emergencyStopHotkey, 'Emergency stop')}
                    onChange={(h) => h && save({ ...settings, emergencyStopHotkey: h })} />
                </Field>
                <Field label="Enable / disable all hotkeys" hint="Quickly pause every macro hotkey, e.g. while chatting.">
                  <HotkeyInput value={settings.toggleHotkeysHotkey} conflict={conflictFor(settings.toggleHotkeysHotkey, 'Toggle hotkeys')} onChange={(h) => save({ ...settings, toggleHotkeysHotkey: h })} />
                </Field>
                <Field label="Start / stop recording" hint="Starts instantly (no countdown) from anywhere.">
                  <HotkeyInput value={settings.recordHotkey} conflict={conflictFor(settings.recordHotkey, 'Start/stop recording')} onChange={(h) => save({ ...settings, recordHotkey: h })} />
                </Field>
                <div className="flex flex-col justify-end">
                  <Toggle checked={settings.hotkeysEnabled} onChange={(v) => save({ ...settings, hotkeysEnabled: v })} label="Macro hotkeys enabled" description="Master switch for all macro hotkeys" />
                </div>
              </div>
              {conflicts.length > 0 && (
                <div className="mt-5 rounded-lg border border-warn/30 bg-warn/10 p-3 text-[12px] text-warn">
                  <div className="mb-1 font-medium">Conflicts in the active profile</div>
                  {conflicts.map((c) => <div key={formatHotkey(c.hotkey)}>{formatHotkey(c.hotkey)} → {c.owners.join(', ')}</div>)}
                </div>
              )}
              <p className="mt-5 text-[11.5px] text-dim">Hotkeys are observed with a global input hook and are not blocked from reaching the focused application. Mouse buttons 4/5 and middle click can be used as hotkeys.</p>
            </Card>
          )}

          {section === 'playback' && (
            <Card title="Playback engine">
              <div className="space-y-4">
                <Toggle checked={pb.releaseHeldOnStop} onChange={(v) => save({ ...settings, playback: { ...pb, releaseHeldOnStop: v } })} label="Release held keys when a macro stops" description="Strongly recommended — prevents stuck keys after stop or error" />
                <Toggle checked={pb.highPrecisionTimer} onChange={(v) => save({ ...settings, playback: { ...pb, highPrecisionTimer: v } })} label="High-precision timing" description="Raises the Windows timer resolution to 1 ms while a macro plays" />
                <Toggle checked={pb.useScanCodes} onChange={(v) => save({ ...settings, playback: { ...pb, useScanCodes: v } })} label="Send hardware scan codes" description="Best compatibility with games (DirectInput / raw input). Turn off to send virtual-key codes. Applies after restart." />
                <div className="grid grid-cols-2 gap-4">
                  <Field label="Minimum loop iteration" hint="Infinite-loop guard: each loop pass takes at least this long.">
                    <NumberInput value={pb.minLoopIterationMs} min={0.1} max={1000} step={0.5} suffix="ms" onChange={(v) => save({ ...settings, playback: { ...pb, minLoopIterationMs: v } })} />
                  </Field>
                  <Field label="Max concurrent macros">
                    <NumberInput value={pb.maxConcurrentMacros} min={1} max={16} onChange={(v) => save({ ...settings, playback: { ...pb, maxConcurrentMacros: v } })} />
                  </Field>
                </div>
              </div>
            </Card>
          )}

          {section === 'recording' && (
            <Card title="Recording">
              <div className="space-y-4">
                <Toggle checked={rec.recordMouseMove} onChange={(v) => save({ ...settings, recording: { ...rec, recordMouseMove: v } })} label="Record mouse movement" />
                <Toggle checked={rec.recordClickPositions} onChange={(v) => save({ ...settings, recording: { ...rec, recordClickPositions: v } })} label="Store click positions" />
                <div className="grid grid-cols-3 gap-4">
                  <Field label="Move sampling"><NumberInput value={rec.moveSampleMs} min={1} max={1000} suffix="ms" onChange={(v) => save({ ...settings, recording: { ...rec, moveSampleMs: v } })} /></Field>
                  <Field label="Countdown"><NumberInput value={rec.countdownSec} min={0} max={10} suffix="s" onChange={(v) => save({ ...settings, recording: { ...rec, countdownSec: v } })} /></Field>
                  <Field label="Ignore gaps under"><NumberInput value={rec.minDelayMs} min={0} max={1000} suffix="ms" onChange={(v) => save({ ...settings, recording: { ...rec, minDelayMs: v } })} /></Field>
                </div>
              </div>
            </Card>
          )}

          {section === 'appearance' && (
            <Card title="Appearance">
              <div className="space-y-5">
                <Field label="Accent color">
                  <div className="flex items-center gap-2">
                    {ACCENTS.map((c) => (
                      <button key={c} onClick={() => save({ ...settings, appearance: { ...ap, accent: c } })}
                        className={`h-8 w-8 rounded-full border-2 transition ${ap.accent === c ? 'scale-110 border-white' : 'border-transparent hover:scale-105'}`} style={{ background: c }} aria-label={c} />
                    ))}
                    <input type="color" value={ap.accent} onChange={(e) => save({ ...settings, appearance: { ...ap, accent: e.target.value } })} className="ml-2 h-8 w-10 cursor-pointer rounded-lg border border-line bg-panel2 p-0.5" />
                  </div>
                </Field>
                <Toggle checked={ap.compactLists} onChange={(v) => save({ ...settings, appearance: { ...ap, compactLists: v } })} label="Compact action lists" description="Denser rows in the editor" />
                <Toggle checked={ap.reduceMotion} onChange={(v) => save({ ...settings, appearance: { ...ap, reduceMotion: v } })} label="Reduce motion" description="Disable animations and transitions" />
              </div>
            </Card>
          )}

          {section === 'startup' && (
            <Card title="Application startup">
              <div className="space-y-4">
                <Toggle checked={st.launchOnLogin} onChange={(v) => save({ ...settings, startup: { ...st, launchOnLogin: v } })} label="Launch when Windows starts" description="Starts in the tray so hotkeys are ready" />
                <Toggle checked={st.startMinimized} onChange={(v) => save({ ...settings, startup: { ...st, startMinimized: v } })} label="Start minimized to tray" />
                <Toggle checked={st.minimizeToTray} onChange={(v) => save({ ...settings, startup: { ...st, minimizeToTray: v } })} label="Closing the window keeps Macrolith running in the tray" description="Quit from the tray menu" />
              </div>
            </Card>
          )}

          {section === 'data' && (
            <>
              <Card title="Backup & restore">
                <div className="space-y-4">
                  <p className="text-[12.5px] text-mute">A backup contains every profile, macro and setting in a single file.</p>
                  <div className="flex gap-2">
                    <Button icon={<Archive size={14} />} onClick={async () => { const p = await attempt(() => api().createBackup()); if (p) useStore.getState().toast('Backup created', 'ok'); }}>Create backup…</Button>
                    <Button icon={<RotateCcw size={14} />} onClick={async () => { const ok = await attempt(() => api().restoreBackup()); if (ok) useStore.getState().toast('Backup restored', 'ok'); }}>Restore backup…</Button>
                  </div>
                  <Toggle checked={settings.autoBackup} onChange={(v) => save({ ...settings, autoBackup: v })} label="Automatic backups" description="A backup is written at every start (the last 10 are kept)" />
                </div>
              </Card>
              <Card title="Storage">
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0"><div className="label">Data folder</div><div className="truncate font-mono text-[12px] text-mute">{info?.dataDir}</div></div>
                  <Button icon={<FolderOpen size={14} />} onClick={() => api().openDataFolder()}>Open</Button>
                </div>
                <div className="mt-4 flex justify-end">
                  <Button variant="danger" onClick={async () => {
                    if (!(await confirm('Reset all settings to defaults? Macros and profiles are kept.', { danger: true, confirmLabel: 'Reset' }))) return;
                    await save({ ...defaultSettings(), activeProfileId: settings.activeProfileId });
                  }}>Reset settings</Button>
                </div>
              </Card>
            </>
          )}

          {section === 'logs' && (
            <Card title="Activity log" actions={<Button size="sm" icon={<FolderOpen size={13} />} onClick={() => api().openLogsFolder()}>Open log folder</Button>} padded={false}>
              <div className="h-[460px] overflow-auto p-3 font-mono text-[11.5px]">
                {[...logs].reverse().map((l, i) => (
                  <div key={i} className="flex gap-3 py-0.5">
                    <span className="shrink-0 text-dim">{new Date(l.ts).toLocaleTimeString()}</span>
                    <span className={l.level === 'error' ? 'text-bad' : l.level === 'warn' ? 'text-warn' : 'text-mute'}>{l.msg}</span>
                  </div>
                ))}
              </div>
            </Card>
          )}

          <div className="flex items-center gap-2 px-1 text-[11px] text-dim"><Monitor size={12} /> Macrolith {info?.version} · {info?.platform} · hook {info?.hookAvailable ? 'active' : 'unavailable'} · injection {info?.backendAvailable ? 'ready' : 'unavailable'}</div>
        </div>
      </div>
    </>
  );
}
