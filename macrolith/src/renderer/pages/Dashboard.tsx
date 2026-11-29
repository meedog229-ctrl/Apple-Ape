import { Circle, Keyboard, Library, Pause, Play, Plus, Power, Square, Timer, Zap } from 'lucide-react';
import type { ReactNode } from 'react';
import { countActions, estimateDuration, formatHotkey, newMacro } from '../../shared/model';
import { HotkeyView } from '../components/inputs';
import { Badge, Button, Card, Empty, IconButton, PageHeader } from '../components/ui';
import { api, attempt, useStore } from '../lib/store';
import { fmtDuration, fmtRelative } from '../lib/format';

function Stat({ icon, label, value, sub, tone }: { icon: ReactNode; label: string; value: ReactNode; sub?: ReactNode; tone?: string }) {
  return (
    <div className="card flex items-center gap-4 p-4">
      <div className={`flex h-10 w-10 items-center justify-center rounded-xl ${tone ?? 'bg-accent/15 text-accent'}`}>{icon}</div>
      <div className="min-w-0">
        <div className="label">{label}</div>
        <div className="truncate text-lg font-semibold leading-tight">{value}</div>
        {sub && <div className="truncate text-[11.5px] text-mute">{sub}</div>}
      </div>
    </div>
  );
}

export function Dashboard() {
  const { macros, profiles, settings, runs, recorder, go, lastFinished } = useStore();
  if (!settings) return null;
  const active = profiles.find((p) => p.id === settings.activeProfileId);
  const inProfile = macros.filter((m) => m.profileId === settings.activeProfileId);
  const recent = [...macros].filter((m) => m.lastRunAt).sort((a, b) => (b.lastRunAt ?? 0) - (a.lastRunAt ?? 0)).slice(0, 6);
  const bound = inProfile.filter((m) => m.hotkey && m.hotkeyEnabled);

  const createMacro = async () => {
    const m = await attempt(() => api().saveMacro(newMacro(settings.activeProfileId)));
    if (m) go('editor', m.id);
  };

  return (
    <>
      <PageHeader title="Dashboard" subtitle="Overview of your automation workspace"
        actions={<>
          <Button icon={<Plus size={15} />} onClick={createMacro}>New macro</Button>
          <Button variant="primary" icon={<Circle size={14} />} onClick={() => go('recorder')}>Record</Button>
        </>} />

      <div className="grid grid-cols-4 gap-4">
        <Stat icon={<Library size={18} />} label="Saved macros" value={macros.length} sub={`${inProfile.length} in ${active?.name ?? 'profile'}`} />
        <Stat icon={<Zap size={18} />} label="Active profile" value={active?.name ?? '—'} sub={`${bound.length} hotkey${bound.length === 1 ? '' : 's'} bound`} />
        <Stat icon={<Circle size={18} />} label="Recorder" tone={recorder.state === 'idle' ? 'bg-panel3 text-mute' : 'bg-bad/15 text-bad'}
          value={recorder.state === 'idle' ? 'Idle' : recorder.state === 'countdown' ? `Starts in ${recorder.countdown}` : recorder.state === 'paused' ? 'Paused' : 'Recording'}
          sub={recorder.state === 'idle' ? <>Toggle with <span className="text-ink">{formatHotkey(settings.recordHotkey)}</span></> : `${recorder.actionCount} actions captured`} />
        <Stat icon={<Play size={18} />} label="Playback" tone={runs.length ? 'bg-ok/15 text-ok' : 'bg-panel3 text-mute'}
          value={runs.length ? `${runs.length} running` : 'Idle'}
          sub={lastFinished ? `Last: ${lastFinished.macroName} · ${lastFinished.reason}` : 'No runs yet this session'} />
      </div>

      <div className="mt-4 grid grid-cols-3 gap-4">
        <Card title="Running now" className="col-span-2" padded={runs.length === 0}
          actions={runs.length > 0 && <Button size="sm" variant="danger" icon={<Square size={12} />} onClick={() => attempt(() => api().stopAll())}>Stop all</Button>}>
          {runs.length === 0 ? (
            <div className="py-6 text-center text-[12.5px] text-mute">Nothing is playing. Start a macro with its hotkey or the play button.</div>
          ) : (
            <ul className="divide-y divide-line">
              {runs.map((r) => (
                <li key={r.runId} className="flex items-center gap-3 px-4 py-3">
                  <span className={`h-2 w-2 rounded-full ${r.state === 'paused' ? 'bg-warn' : 'bg-ok animate-pulse'}`} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{r.macroName} {r.dryRun && <Badge tone="accent">simulation</Badge>}</div>
                    <div className="text-[11.5px] text-mute">
                      Iteration {r.iteration}{r.totalIterations ? ` / ${r.totalIterations}` : ' / ∞'} · running {fmtDuration(Date.now() - r.startedAt)}
                    </div>
                  </div>
                  {r.state === 'paused'
                    ? <IconButton title="Resume" onClick={() => attempt(() => api().resumeRun(r.runId))}><Play size={14} /></IconButton>
                    : <IconButton title="Pause" onClick={() => attempt(() => api().pauseRun(r.runId))}><Pause size={14} /></IconButton>}
                  <IconButton title="Stop" onClick={() => attempt(() => api().stopRun(r.runId))}><Square size={13} /></IconButton>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Quick controls">
          <div className="space-y-2.5">
            <Button className="w-full justify-start" icon={<Power size={15} />} onClick={() => attempt(() => api().saveSettings({ ...settings, hotkeysEnabled: !settings.hotkeysEnabled }))}>
              {settings.hotkeysEnabled ? 'Disable' : 'Enable'} all hotkeys
              <span className="ml-auto text-[11px] text-dim">{formatHotkey(settings.toggleHotkeysHotkey)}</span>
            </Button>
            <Button className="w-full justify-start" icon={<Square size={14} />} onClick={() => attempt(() => api().stopAll())} disabled={!runs.length}>
              Emergency stop <span className="ml-auto text-[11px] text-dim">{formatHotkey(settings.emergencyStopHotkey)}</span>
            </Button>
            <Button className="w-full justify-start" icon={<Circle size={14} />} onClick={() => go('recorder')}>
              Open recorder <span className="ml-auto text-[11px] text-dim">{formatHotkey(settings.recordHotkey)}</span>
            </Button>
            <Button className="w-full justify-start" icon={<Library size={15} />} onClick={() => go('macros')}>Browse macros</Button>
          </div>
        </Card>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-4">
        <Card title="Recently used" padded={recent.length === 0}>
          {recent.length === 0 ? <Empty icon={<Timer size={20} />} title="No recent runs">Macros you play will show up here.</Empty> : (
            <ul className="divide-y divide-line">
              {recent.map((m) => <MacroRow key={m.id} id={m.id} />)}
            </ul>
          )}
        </Card>
        <Card title={`Hotkeys in ${active?.name ?? 'profile'}`} padded={bound.length === 0}>
          {bound.length === 0 ? <Empty icon={<Keyboard size={20} />} title="No hotkeys bound">Assign a hotkey to a macro in the editor to trigger it from anywhere.</Empty> : (
            <ul className="divide-y divide-line">
              {bound.slice(0, 8).map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <button className="truncate text-left font-medium hover:text-accent" onClick={() => go('editor', m.id)}>{m.name}</button>
                  <div className="flex items-center gap-2"><Badge>{m.activation}</Badge><HotkeyView hotkey={m.hotkey} /></div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}

function MacroRow({ id }: { id: string }) {
  const { macros, runs, go } = useStore();
  const m = macros.find((x) => x.id === id);
  if (!m) return null;
  const running = runs.find((r) => r.macroId === m.id);
  return (
    <li className="flex items-center gap-3 px-4 py-2.5">
      <span className="h-8 w-1 rounded-full" style={{ background: m.color }} />
      <button className="min-w-0 flex-1 text-left" onClick={() => go('editor', m.id)}>
        <div className="truncate font-medium hover:text-accent">{m.name}</div>
        <div className="text-[11.5px] text-mute">{countActions(m.actions)} actions · {fmtDuration(estimateDuration(m.actions))} · {fmtRelative(m.lastRunAt)}</div>
      </button>
      {running
        ? <IconButton title="Stop" onClick={() => attempt(() => api().stopRun(running.runId))}><Square size={13} /></IconButton>
        : <IconButton title="Play" onClick={() => attempt(() => api().play(m.id))}><Play size={14} /></IconButton>}
    </li>
  );
}
