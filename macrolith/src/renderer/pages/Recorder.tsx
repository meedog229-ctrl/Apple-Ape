import { useEffect, useRef, useState } from 'react';
import { Circle, Pause, Play, Save, Square, Trash2, Wand2 } from 'lucide-react';
import { ACTION_META, describeAction, estimateDuration, formatHotkey, newMacro } from '../../shared/model';
import type { Action } from '../../shared/types';
import { ActionIcon, ACTION_COLORS } from '../components/actionIcon';
import { Button, Card, Empty, Field, NumberInput, PageHeader, Toggle } from '../components/ui';
import { api, attempt, useStore } from '../lib/store';
import { fmtDuration } from '../lib/format';

export function RecorderPage() {
  const { recorder, recorderActions, settings, profiles, go, toast } = useStore();
  const [name, setName] = useState('');
  const [profileId, setProfileId] = useState(settings?.activeProfileId ?? '');
  const [elapsed, setElapsed] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (recorder.state !== 'recording' || !recorder.startedAt) return;
    const t = setInterval(() => setElapsed(Date.now() - recorder.startedAt!), 200);
    return () => clearInterval(t);
  }, [recorder.state, recorder.startedAt]);

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [recorderActions.length]);

  if (!settings) return null;
  const rec = settings.recording;
  const setRec = (p: Partial<typeof rec>) => attempt(() => api().saveSettings({ ...settings, recording: { ...rec, ...p } }));
  const idle = recorder.state === 'idle';
  const hasResult = idle && recorderActions.length > 0;

  const save = async (openEditor: boolean) => {
    const m = newMacro(profileId || settings.activeProfileId, name.trim() || `Recording ${new Date().toLocaleString()}`);
    m.actions = recorderActions;
    const saved = await attempt(() => api().saveMacro(m), openEditor ? undefined : 'Macro saved');
    if (!saved) return;
    await api().discardRecording();
    setName('');
    if (openEditor) go('editor', saved.id);
  };

  const counts = recorderActions.reduce<Record<string, number>>((acc, a) => {
    const k = a.type === 'delay' ? 'delay' : a.type.startsWith('key') ? 'key' : 'mouse';
    acc[k] = (acc[k] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <>
      <PageHeader title="Macro Recorder" subtitle={<>Captures keyboard and mouse input system-wide with exact timing. Toggle from anywhere with <span className="text-ink">{formatHotkey(settings.recordHotkey)}</span>.</>} />

      <div className="grid grid-cols-[1fr_320px] gap-4">
        <div className="space-y-4">
          <div className="card flex items-center gap-6 p-6">
            <button
              onClick={() => attempt<unknown>(() => (idle ? api().startRecording() : api().stopRecording()))}
              className={`relative flex h-20 w-20 shrink-0 items-center justify-center rounded-full transition ${idle ? 'bg-bad/90 hover:bg-bad shadow-[0_0_40px_-8px_rgba(248,113,113,.6)]' : 'bg-panel3 border border-bad/40 animate-pulsering'}`}
              title={idle ? 'Start recording' : 'Stop recording'}>
              {idle ? <Circle size={30} fill="white" className="text-white" /> : <Square size={26} fill="#f87171" className="text-bad" />}
            </button>
            <div className="min-w-0 flex-1">
              <div className="text-2xl font-semibold tracking-tight">
                {recorder.state === 'idle' && (hasResult ? 'Recording complete' : 'Ready to record')}
                {recorder.state === 'countdown' && <>Starting in <span className="text-bad">{recorder.countdown}</span>…</>}
                {recorder.state === 'recording' && <span className="font-mono">{fmtDuration(elapsed)}</span>}
                {recorder.state === 'paused' && 'Paused'}
              </div>
              <div className="mt-1 text-[12.5px] text-mute">
                {idle && !hasResult && 'Press the button, switch to your target window during the countdown, then perform the actions.'}
                {idle && hasResult && `${recorderActions.length} actions · ${fmtDuration(estimateDuration(recorderActions))} total. Save it below or discard.`}
                {!idle && `${recorder.actionCount} actions · ${counts.key ?? 0} keys · ${counts.mouse ?? 0} mouse · ${counts.delay ?? 0} delays`}
              </div>
            </div>
            <div className="flex gap-2">
              {recorder.state === 'recording' && <Button icon={<Pause size={15} />} onClick={() => attempt(() => api().pauseRecording())}>Pause</Button>}
              {recorder.state === 'paused' && <Button variant="primary" icon={<Play size={15} />} onClick={() => attempt(() => api().resumeRecording())}>Resume</Button>}
              {!idle && <Button variant="danger" icon={<Square size={13} />} onClick={() => attempt(() => api().stopRecording())}>Stop</Button>}
            </div>
          </div>

          <Card title={`Captured actions (${recorderActions.length})`} padded={false}
            actions={hasResult && <Button size="sm" variant="ghost" icon={<Trash2 size={13} />} onClick={() => { void api().discardRecording(); toast('Recording discarded'); }}>Discard</Button>}>
            <div ref={listRef} className="h-[380px] overflow-auto">
              {recorderActions.length === 0 ? (
                <Empty icon={<Wand2 size={20} />} title="Nothing captured yet">Key presses, clicks, scrolls and (optionally) mouse movement appear here in real time.</Empty>
              ) : (
                <ActionStream actions={recorderActions} />
              )}
            </div>
          </Card>

          {hasResult && (
            <Card title="Save recording">
              <div className="grid grid-cols-[1fr_220px_auto_auto] items-end gap-3">
                <Field label="Name"><input className="input" value={name} autoFocus placeholder="My macro" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save(true)} /></Field>
                <Field label="Profile">
                  <select className="input" value={profileId} onChange={(e) => setProfileId(e.target.value)}>
                    {profiles.map((p) => <option key={p.id} value={p.id} className="bg-panel2">{p.name}</option>)}
                  </select>
                </Field>
                <Button icon={<Save size={14} />} onClick={() => save(false)}>Save</Button>
                <Button variant="primary" onClick={() => save(true)}>Save &amp; edit</Button>
              </div>
            </Card>
          )}
        </div>

        <div className="space-y-4">
          <Card title="Recording options">
            <div className="space-y-4">
              <Toggle checked={rec.recordMouseMove} onChange={(v) => setRec({ recordMouseMove: v })} label="Record mouse movement" description="Capture the cursor path, not just clicks" />
              {rec.recordMouseMove && (
                <Field label="Movement sampling" hint="Minimum interval between recorded moves. Lower = smoother, larger macros.">
                  <NumberInput value={rec.moveSampleMs} min={1} max={1000} suffix="ms" onChange={(v) => setRec({ moveSampleMs: v })} />
                </Field>
              )}
              <Toggle checked={rec.recordClickPositions} onChange={(v) => setRec({ recordClickPositions: v })} label="Store click positions" description="Each click remembers where it happened" />
              <Field label="Countdown" hint="Time to switch windows after pressing record (hotkey starts instantly).">
                <NumberInput value={rec.countdownSec} min={0} max={10} suffix="s" onChange={(v) => setRec({ countdownSec: v })} />
              </Field>
              <Field label="Ignore gaps shorter than">
                <NumberInput value={rec.minDelayMs} min={0} max={1000} suffix="ms" onChange={(v) => setRec({ minDelayMs: v })} />
              </Field>
            </div>
          </Card>
          <Card title="Tips">
            <ul className="list-disc space-y-1.5 pl-4 text-[12px] text-mute">
              <li>Key auto-repeat is collapsed into a single press.</li>
              <li>Clicks on the Macrolith window and the stop hotkey are left out automatically.</li>
              <li>Keys still held when you stop get a matching release so playback never leaves keys stuck.</li>
              <li>Input generated by a playing macro is never re-recorded.</li>
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}

function ActionStream({ actions }: { actions: Action[] }) {
  const shown = actions.length > 600 ? actions.slice(-600) : actions;
  return (
    <ul className="font-mono text-[12px]">
      {actions.length > 600 && <li className="px-4 py-1.5 text-dim">… {actions.length - 600} earlier actions</li>}
      {shown.map((a, i) => (
        <li key={a.id} className="flex items-center gap-3 border-b border-line/50 px-4 py-1.5">
          <span className="w-10 text-right text-dim">{actions.length - shown.length + i + 1}</span>
          <span style={{ color: ACTION_COLORS[a.type] }}><ActionIcon type={a.type} size={13} /></span>
          <span className="w-24 text-mute">{ACTION_META[a.type].label}</span>
          <span className="truncate">{describeAction(a)}</span>
        </li>
      ))}
    </ul>
  );
}
