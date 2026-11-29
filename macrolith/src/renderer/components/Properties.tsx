import { useState } from 'react';
import { Crosshair, Image as ImageIcon, Upload, AppWindow } from 'lucide-react';
import { MOUSE_BUTTONS, type MouseButton } from '../../shared/keys';
import { ACTION_META, defaultCondition } from '../../shared/model';
import type { Action, Condition, ConditionKind, Macro } from '../../shared/types';
import { api, attempt, useStore } from '../lib/store';
import { ActionIcon, ACTION_COLORS } from './actionIcon';
import { KeySelect } from './inputs';
import { Button, Field, NumberInput, Segmented, Select, Toggle } from './ui';

const PICK_DELAY = 3;

function usePicker() {
  const [busy, setBusy] = useState<string | null>(null);
  const toast = useStore((s) => s.toast);
  const run = async <T,>(label: string, fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(label);
    toast(`Move the mouse to the target — capturing in ${PICK_DELAY} s`, 'info');
    try { return await attempt(fn); } finally { setBusy(null); }
  };
  return { busy, run };
}

export function ActionProperties({ action, onChange, macros, currentMacroId }: {
  action: Action; onChange: (a: Action) => void; macros: Macro[]; currentMacroId: string;
}) {
  const set = (p: Partial<Action>) => onChange({ ...action, ...p } as Action);
  const { busy, run } = usePicker();
  const pickPos = async (apply: (x: number, y: number) => void) => {
    const r = await run('pos', () => api().pickPoint(PICK_DELAY));
    if (r) apply(r.x, r.y);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2.5">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg" style={{ background: `${ACTION_COLORS[action.type]}22`, color: ACTION_COLORS[action.type] }}>
          <ActionIcon type={action.type} size={16} />
        </span>
        <div>
          <div className="font-semibold">{ACTION_META[action.type].label}</div>
          <div className="text-[11px] text-mute">{ACTION_META[action.type].category}</div>
        </div>
      </div>

      {(action.type === 'keyDown' || action.type === 'keyUp' || action.type === 'keyTap') && (
        <>
          <Field label="Key"><KeySelect value={action.key} onChange={(key) => set({ key })} /></Field>
          <Field label="Type">
            <Segmented value={action.type} onChange={(type) => set({ type } as Partial<Action>)}
              options={[{ value: 'keyDown', label: 'Down' }, { value: 'keyUp', label: 'Up' }, { value: 'keyTap', label: 'Press' }]} />
          </Field>
          {action.type === 'keyTap' && <p className="text-[11.5px] text-dim">Press = key down, 15 ms hold, key up.</p>}
        </>
      )}

      {(action.type === 'mouseDown' || action.type === 'mouseUp' || action.type === 'mouseClick') && (
        <>
          <Field label="Button">
            <Select value={action.button} onChange={(button) => set({ button: button as MouseButton })} options={MOUSE_BUTTONS.map((b) => ({ value: b.id, label: b.label }))} />
          </Field>
          <Field label="Type">
            <Segmented value={action.type} onChange={(type) => set({ type } as Partial<Action>)}
              options={[{ value: 'mouseDown', label: 'Down' }, { value: 'mouseUp', label: 'Up' }, { value: 'mouseClick', label: 'Click' }]} />
          </Field>
          <Toggle checked={action.x !== undefined} onChange={(v) => set(v ? { x: 0, y: 0 } : { x: undefined, y: undefined })} label="At a fixed position" description="Move the cursor there first" />
          {action.x !== undefined && (
            <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
              <Field label="X"><NumberInput value={action.x} onChange={(x) => set({ x })} /></Field>
              <Field label="Y"><NumberInput value={action.y ?? 0} onChange={(y) => set({ y })} /></Field>
              <Button icon={<Crosshair size={14} />} disabled={!!busy} onClick={() => pickPos((x, y) => set({ x, y }))}>{busy ? '…' : 'Pick'}</Button>
            </div>
          )}
        </>
      )}

      {action.type === 'mouseMove' && (
        <>
          <Field label="Mode">
            <Segmented value={action.mode} onChange={(mode) => set({ mode })} options={[{ value: 'absolute', label: 'Absolute' }, { value: 'relative', label: 'Relative' }]} />
          </Field>
          <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
            <Field label={action.mode === 'absolute' ? 'X' : 'ΔX'}><NumberInput value={action.x} onChange={(x) => set({ x })} /></Field>
            <Field label={action.mode === 'absolute' ? 'Y' : 'ΔY'}><NumberInput value={action.y} onChange={(y) => set({ y })} /></Field>
            {action.mode === 'absolute' && <Button icon={<Crosshair size={14} />} disabled={!!busy} onClick={() => pickPos((x, y) => set({ x, y }))}>{busy ? '…' : 'Pick'}</Button>}
          </div>
          <Field label="Duration" hint="0 = instant jump. Otherwise the cursor glides with easing.">
            <NumberInput value={action.durationMs ?? 0} min={0} max={60000} suffix="ms" onChange={(durationMs) => set({ durationMs })} />
          </Field>
          {action.mode === 'relative' && <p className="text-[11.5px] text-dim">Relative moves are what most 3D games read for camera/aim. Windows pointer acceleration can scale them.</p>}
        </>
      )}

      {action.type === 'scroll' && (
        <div className="grid grid-cols-2 gap-2">
          <Field label="Vertical" hint="+ down / − up"><NumberInput value={action.dy} min={-100} max={100} suffix="notch" onChange={(dy) => set({ dy })} /></Field>
          <Field label="Horizontal" hint="+ right / − left"><NumberInput value={action.dx} min={-100} max={100} suffix="notch" onChange={(dx) => set({ dx })} /></Field>
        </div>
      )}

      {action.type === 'delay' && (
        <>
          <Field label="Duration"><NumberInput value={action.ms} min={0} max={86_400_000} step={10} suffix="ms" onChange={(ms) => set({ ms })} /></Field>
          <Field label="Random variation" hint={action.randomMs ? `Each run waits between ${Math.max(0, action.ms - action.randomMs)} and ${action.ms + action.randomMs} ms.` : 'Adds ± jitter to look less robotic.'}>
            <NumberInput value={action.randomMs ?? 0} min={0} max={86_400_000} suffix="± ms" onChange={(randomMs) => set({ randomMs })} />
          </Field>
          <div className="flex flex-wrap gap-1.5">
            {[16, 50, 100, 250, 500, 1000].map((v) => <Button key={v} size="sm" variant="ghost" onClick={() => set({ ms: v })}>{v} ms</Button>)}
          </div>
        </>
      )}

      {action.type === 'text' && (
        <>
          <Field label="Text"><textarea className="input h-24 py-2 font-mono" value={action.text} onChange={(e) => set({ text: e.target.value })} /></Field>
          <Field label="Delay per character"><NumberInput value={action.charDelayMs ?? 0} min={0} max={10000} suffix="ms" onChange={(charDelayMs) => set({ charDelayMs })} /></Field>
          <p className="text-[11.5px] text-dim">Typed as Unicode characters — works with any keyboard layout.</p>
        </>
      )}

      {action.type === 'repeat' && (
        <Field label="Repeat count"><NumberInput value={action.count} min={1} max={1_000_000} suffix="×" onChange={(count) => set({ count })} /></Field>
      )}

      {action.type === 'while' && (
        <>
          <ConditionEditor value={action.condition} onChange={(condition) => set({ condition })} />
          <Field label="Max iterations" hint="Safety limit so a condition that never turns false can't run forever.">
            <NumberInput value={action.maxIterations} min={1} max={10_000_000} onChange={(maxIterations) => set({ maxIterations })} />
          </Field>
        </>
      )}

      {action.type === 'if' && <ConditionEditor value={action.condition} onChange={(condition) => set({ condition })} />}

      {action.type === 'waitFor' && (
        <>
          <ConditionEditor value={action.condition} onChange={(condition) => set({ condition })} />
          <div className="grid grid-cols-2 gap-2">
            <Field label="Timeout"><NumberInput value={action.timeoutMs} min={0} max={86_400_000} step={100} suffix="ms" onChange={(timeoutMs) => set({ timeoutMs })} /></Field>
            <Field label="Check every"><NumberInput value={action.pollMs} min={1} max={60000} suffix="ms" onChange={(pollMs) => set({ pollMs })} /></Field>
          </div>
          <Field label="On timeout">
            <Segmented value={action.onTimeout} onChange={(onTimeout) => set({ onTimeout })} options={[{ value: 'continue', label: 'Continue' }, { value: 'stop', label: 'Stop macro' }]} />
          </Field>
        </>
      )}

      {action.type === 'runMacro' && (
        <Field label="Macro" hint="Runs another macro's actions inline (its own repeat settings are ignored).">
          <select className="input" value={action.macroId} onChange={(e) => set({ macroId: e.target.value })}>
            <option value="" className="bg-panel2">Choose a macro…</option>
            {macros.filter((m) => m.id !== currentMacroId).map((m) => <option key={m.id} value={m.id} className="bg-panel2">{m.name}</option>)}
          </select>
        </Field>
      )}

      {action.type === 'activateWindow' && (
        <WindowTitleField value={action.titleContains} onChange={(titleContains) => set({ titleContains })} />
      )}

      {action.type === 'stop' && <p className="text-[12px] text-mute">Ends the macro immediately (including remaining repeats). Held keys are released.</p>}

      <div className="space-y-3 border-t border-line pt-4">
        <Toggle checked={!action.disabled} onChange={(v) => set({ disabled: v ? undefined : true })} label="Enabled" description="Disabled actions are skipped" />
        <Field label="Note"><input className="input" value={action.comment ?? ''} placeholder="Optional comment" onChange={(e) => set({ comment: e.target.value || undefined })} /></Field>
      </div>
    </div>
  );
}

function WindowTitleField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { busy, run } = usePicker();
  return (
    <div className="grid grid-cols-[1fr_auto] items-end gap-2">
      <Field label="Window title contains"><input className="input" value={value} onChange={(e) => onChange(e.target.value)} /></Field>
      <Button icon={<AppWindow size={14} />} disabled={!!busy} onClick={async () => {
        const w = await run('win', () => api().foregroundWindow(PICK_DELAY));
        if (w) onChange(w.title);
      }}>{busy ? '…' : 'Grab'}</Button>
    </div>
  );
}

const CONDITION_KINDS: { value: ConditionKind; label: string }[] = [
  { value: 'pixelColor', label: 'Pixel color' },
  { value: 'imageFound', label: 'Image on screen' },
  { value: 'windowActive', label: 'Window active' },
  { value: 'keyHeld', label: 'Key / button held' },
  { value: 'chance', label: 'Random chance' },
];

export function ConditionEditor({ value, onChange }: { value: Condition; onChange: (c: Condition) => void }) {
  const { busy, run } = usePicker();
  const [capW, setCapW] = useState(48);
  const [capH, setCapH] = useState(48);
  const set = (p: Partial<Condition>) => onChange({ ...value, ...p } as Condition);
  return (
    <div className="space-y-3 rounded-lg border border-line bg-panel2/60 p-3">
      <div className="flex items-center justify-between">
        <span className="label">Condition</span>
        <label className="flex items-center gap-1.5 text-[11.5px] text-mute">
          <input type="checkbox" checked={!!value.negate} onChange={(e) => set({ negate: e.target.checked })} className="accent-[rgb(var(--accent))]" /> Invert (NOT)
        </label>
      </div>
      <Select value={value.kind} onChange={(k) => onChange({ ...defaultCondition(k), negate: value.negate })} options={CONDITION_KINDS} />

      {value.kind === 'pixelColor' && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <Field label="X"><NumberInput value={value.x} onChange={(x) => set({ x })} /></Field>
            <Field label="Y"><NumberInput value={value.y} onChange={(y) => set({ y })} /></Field>
          </div>
          <div className="grid grid-cols-[auto_1fr_1fr] items-end gap-2">
            <input type="color" className="h-8 w-10 cursor-pointer rounded-lg border border-line bg-panel2 p-0.5" value={value.color} onChange={(e) => set({ color: e.target.value })} />
            <Field label="Color"><input className="input font-mono" value={value.color} onChange={(e) => /^#[0-9a-fA-F]{0,6}$/.test(e.target.value) && set({ color: e.target.value })} /></Field>
            <Field label="Tolerance"><NumberInput value={value.tolerance} min={0} max={255} onChange={(tolerance) => set({ tolerance })} /></Field>
          </div>
          <Button className="w-full" icon={<Crosshair size={14} />} disabled={!!busy} onClick={async () => {
            const r = await run('px', () => api().pickPoint(PICK_DELAY));
            if (r) set({ x: r.x, y: r.y, color: r.color ?? value.color });
          }}>{busy ? 'Capturing…' : 'Pick position & color from screen'}</Button>
        </>
      )}

      {value.kind === 'imageFound' && (
        <>
          <div className="flex h-24 items-center justify-center overflow-hidden rounded-lg border border-dashed border-line bg-[repeating-conic-gradient(#1a1e28_0%_25%,#141821_0%_50%)] bg-[length:12px_12px]">
            {value.image ? <img src={value.image} className="max-h-full max-w-full [image-rendering:pixelated]" /> : <span className="text-[11.5px] text-dim">No template yet</span>}
          </div>
          <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
            <Field label="Width"><NumberInput value={capW} min={4} max={800} onChange={setCapW} /></Field>
            <Field label="Height"><NumberInput value={capH} min={4} max={800} onChange={setCapH} /></Field>
            <Button icon={<ImageIcon size={14} />} disabled={!!busy} title="Capture an area centred on the cursor" onClick={async () => {
              const r = await run('img', () => api().captureAroundCursor(PICK_DELAY, capW, capH));
              if (r?.image) set({ image: r.image });
            }}>{busy ? '…' : 'Capture'}</Button>
          </div>
          <Button className="w-full" icon={<Upload size={14} />} onClick={async () => { const img = await attempt(() => api().loadImageFile()); if (img) set({ image: img }); }}>Load image file…</Button>
          <Toggle checked={value.region !== null} onChange={(v) => set({ region: v ? { x: 0, y: 0, w: 800, h: 600 } : null })} label="Search a region only" description="Much faster than the whole screen" />
          {value.region && (
            <div className="grid grid-cols-4 gap-2">
              {(['x', 'y', 'w', 'h'] as const).map((k) => (
                <Field key={k} label={k.toUpperCase()}><NumberInput value={value.region![k]} min={k === 'w' || k === 'h' ? 1 : undefined} onChange={(n) => set({ region: { ...value.region!, [k]: n } })} /></Field>
              ))}
            </div>
          )}
          <Field label="Color tolerance"><NumberInput value={value.tolerance} min={0} max={255} onChange={(tolerance) => set({ tolerance })} /></Field>
          <Toggle checked={!!value.moveToMatch} onChange={(moveToMatch) => set({ moveToMatch })} label="Move cursor to match" description="Then follow with a click to click on it" />
        </>
      )}

      {value.kind === 'windowActive' && (
        <>
          <WindowTitleField value={value.titleContains} onChange={(titleContains) => set({ titleContains })} />
          <Field label="Process name" hint="e.g. game.exe — leave empty to match any"><input className="input" value={value.processName} onChange={(e) => set({ processName: e.target.value })} /></Field>
          <Button className="w-full" icon={<AppWindow size={14} />} disabled={!!busy} onClick={async () => {
            const w = await run('proc', () => api().foregroundWindow(PICK_DELAY));
            if (w) set({ processName: w.process, titleContains: value.titleContains });
          }}>{busy ? 'Waiting…' : 'Use the window focused in 3 s'}</Button>
        </>
      )}

      {value.kind === 'keyHeld' && (
        <Field label="Key or button" hint="Physical state — keys pressed by macros don't count."><KeySelect value={value.key} onChange={(key) => set({ key })} includeMouse /></Field>
      )}

      {value.kind === 'chance' && (
        <Field label="Probability"><NumberInput value={value.percent} min={0} max={100} suffix="%" onChange={(percent) => set({ percent })} /></Field>
      )}
    </div>
  );
}
