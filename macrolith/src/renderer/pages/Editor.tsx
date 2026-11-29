import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown, ArrowUp, ClipboardPaste, Copy, CopyPlus, Download, FlaskConical, Pause, Play, Plus, Redo2, Scissors, Square,
  Trash2, Undo2, Wand2, PenSquare,
} from 'lucide-react';
import {
  ACTION_META, cloneWithNewIds, countActions, createAction, estimateDuration, findAction, findHotkeyConflicts, hotkeysEqual,
  locate, newMacro, type ContainerRef,
} from '../../shared/model';
import type { Action, ActionType, Macro } from '../../shared/types';
import { ActionIcon, ACTION_COLORS } from '../components/actionIcon';
import { ActionTree, type SelectMode } from '../components/ActionTree';
import { HotkeyInput } from '../components/inputs';
import { ActionProperties } from '../components/Properties';
import { computeStartTimes, Timeline } from '../components/Timeline';
import { Badge, Button, Empty, Field, IconButton, Modal, NumberInput, Segmented, Toggle, useConfirm } from '../components/ui';
import { fmtDuration } from '../lib/format';
import { api, attempt, useStore } from '../lib/store';
import {
  collect, duplicate as dupActions, flatten, insertAt, mapAll, mergeAdjacentDelays, mergeKeyPresses, moveActions, moveBy,
  removeIds, replaceAction, topLevelSelection, wrapIn,
} from '../lib/tree';

let clipboard: Action[] = [];
const CLIP_TAG = 'macrolith/actions';

export function EditorPage() {
  const { macros, editingId, go, settings } = useStore();
  const macro = macros.find((m) => m.id === editingId);

  if (!macro) {
    const create = async () => {
      const m = await attempt(() => api().saveMacro(newMacro(settings!.activeProfileId)));
      if (m) go('editor', m.id);
    };
    return (
      <div className="mx-auto max-w-[900px] px-6 py-10">
        <Empty icon={<PenSquare size={22} />} title="Choose a macro to edit">Pick one below, create a new one, or record one.</Empty>
        <div className="mt-2 flex justify-center gap-2">
          <Button variant="primary" icon={<Plus size={15} />} onClick={create}>New macro</Button>
          <Button onClick={() => go('recorder')}>Record</Button>
        </div>
        <div className="mt-8 grid grid-cols-2 gap-2">
          {macros.map((m) => (
            <button key={m.id} onClick={() => go('editor', m.id)} className="card flex items-center gap-3 px-4 py-3 text-left transition hover:border-accent/50">
              <span className="h-8 w-1 rounded-full" style={{ background: m.color }} />
              <div className="min-w-0">
                <div className="truncate font-medium">{m.name}</div>
                <div className="text-[11.5px] text-mute">{countActions(m.actions)} actions</div>
              </div>
            </button>
          ))}
        </div>
      </div>
    );
  }
  return <MacroEditor key={macro.id} initial={macro} />;
}

type SaveState = 'saved' | 'pending' | 'saving' | 'error';

function MacroEditor({ initial }: { initial: Macro }) {
  const { macros, profiles, settings, runs, go, toast } = useStore();
  const [draft, setDraft] = useState<Macro>(initial);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [tab, setTab] = useState<'action' | 'macro'>('macro');
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [addMenu, setAddMenu] = useState<{ ref: ContainerRef | null; x: number; y: number } | null>(null);
  const [tools, setTools] = useState(false);
  const [scalePct, setScalePct] = useState(100);
  const history = useRef<{ past: Action[][]; future: Action[][] }>({ past: [], future: [] });
  const saveTimer = useRef<number | null>(null);
  const latest = useRef(draft);
  latest.current = draft;
  const { confirm, node: confirmNode } = useConfirm();

  const run = runs.find((r) => r.macroId === draft.id);
  const runningId = run?.currentActionId ?? null;

  /* ------------------------------- persistence ------------------------------ */

  const flush = useCallback(async () => {
    if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
    setSaveState('saving');
    try {
      await api().saveMacro(latest.current);
      setSaveState('saved');
    } catch (e) {
      setSaveState('error');
      toast(`Save failed: ${e instanceof Error ? e.message : String(e)}`, 'error');
    }
  }, [toast]);

  const scheduleSave = useCallback(() => {
    setSaveState('pending');
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => void flush(), 600);
  }, [flush]);

  useEffect(() => () => { if (saveTimer.current) { clearTimeout(saveTimer.current); void api().saveMacro(latest.current); } }, []);

  const patchMacro = (p: Partial<Macro>) => { setDraft((d) => ({ ...d, ...p })); scheduleSave(); };

  const commit = (actions: Action[], select?: string[]) => {
    lastEdited.current = '';
    history.current.past.push(draft.actions);
    if (history.current.past.length > 200) history.current.past.shift();
    history.current.future = [];
    setDraft((d) => ({ ...d, actions }));
    if (select) { setSelected(new Set(select)); setAnchor(select[select.length - 1] ?? null); }
    scheduleSave();
  };

  const undo = () => {
    const prev = history.current.past.pop();
    if (!prev) return;
    history.current.future.push(draft.actions);
    setDraft((d) => ({ ...d, actions: prev }));
    scheduleSave();
  };
  const redo = () => {
    const next = history.current.future.pop();
    if (!next) return;
    history.current.past.push(draft.actions);
    setDraft((d) => ({ ...d, actions: next }));
    scheduleSave();
  };

  /* -------------------------------- selection ------------------------------- */

  const order = useMemo(() => flatten(draft.actions, collapsed).map((f) => f.action.id), [draft.actions, collapsed]);
  const sel = useMemo(() => topLevelSelection(draft.actions, selected), [draft.actions, selected]);
  const single = sel.length === 1 ? findAction(draft.actions, sel[0]) : undefined;

  const onSelect = (id: string, mode: SelectMode) => {
    if (mode === 'single') { setSelected(new Set([id])); setAnchor(id); }
    else if (mode === 'toggle') { const n = new Set(selected); if (n.has(id)) n.delete(id); else n.add(id); setSelected(n); setAnchor(id); }
    else {
      const a = anchor ? order.indexOf(anchor) : -1, b = order.indexOf(id);
      if (a < 0) { setSelected(new Set([id])); setAnchor(id); return; }
      setSelected(new Set(order.slice(Math.min(a, b), Math.max(a, b) + 1)));
    }
    setTab('action');
  };

  /* --------------------------------- editing -------------------------------- */

  const insertActions = (items: Action[], ref?: ContainerRef | null) => {
    let target: ContainerRef = { parentId: null, slot: 'children' };
    let index = draft.actions.length;
    if (ref) {
      target = ref;
      const parent = ref.parentId ? findAction(draft.actions, ref.parentId) : null;
      const list = parent ? (parent.type === 'if' ? parent[ref.slot as 'then' | 'else'] : (parent as { children: Action[] }).children) : draft.actions;
      index = list.length;
    } else if (sel.length) {
      const loc = locate(draft.actions, sel[sel.length - 1]);
      if (loc) { target = loc.ref; index = loc.index + 1; }
    }
    if (ref?.parentId) setCollapsed((c) => { const n = new Set(c); n.delete(ref.parentId!); return n; });
    commit(insertAt(draft.actions, target, index, items), items.map((i) => i.id));
  };

  const addAction = (type: ActionType, ref: ContainerRef | null) => {
    const a = createAction(type);
    if (a.type === 'mouseMove' && a.mode === 'absolute') { /* filled via Pick */ }
    insertActions([a], ref);
    setTab('action');
    setAddMenu(null);
  };

  const del = () => { if (sel.length) commit(removeIds(draft.actions, new Set(sel)), []); };
  const copy = () => {
    if (!sel.length) return;
    clipboard = collect(draft.actions, sel).map((a) => structuredClone(a));
    void navigator.clipboard?.writeText(JSON.stringify({ [CLIP_TAG]: clipboard })).catch(() => {});
    toast(`Copied ${clipboard.length} action${clipboard.length === 1 ? '' : 's'}`);
  };
  const cut = () => { copy(); del(); };
  const paste = async () => {
    let items = clipboard;
    try {
      const text = await navigator.clipboard?.readText();
      const parsed = text ? JSON.parse(text) : null;
      if (parsed && Array.isArray(parsed[CLIP_TAG])) items = parsed[CLIP_TAG];
    } catch { /* not our data */ }
    if (!items.length) return;
    insertActions(items.map((a) => cloneWithNewIds(a)));
  };
  const duplicate = () => { const r = dupActions(draft.actions, sel); if (r.newIds.length) commit(r.root, r.newIds); };
  const move = (dir: -1 | 1) => { const r = moveBy(draft.actions, sel, dir); if (r !== draft.actions) commit(r, sel); };

  const onMove = (dragIds: string[] | null, ref: ContainerRef, index: number) => {
    if (!dragIds?.length) return;
    const r = moveActions(draft.actions, dragIds, ref, index);
    if (r !== draft.actions) commit(r, dragIds);
  };

  const dragIdsFor = (id: string) => (selected.has(id) ? sel : [id]);

  /* ------------------------------ shortcuts --------------------------------- */

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      const ctrl = e.ctrlKey || e.metaKey;
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); del(); }
      else if (ctrl && e.key.toLowerCase() === 'c') { e.preventDefault(); copy(); }
      else if (ctrl && e.key.toLowerCase() === 'x') { e.preventDefault(); cut(); }
      else if (ctrl && e.key.toLowerCase() === 'v') { e.preventDefault(); void paste(); }
      else if (ctrl && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicate(); }
      else if (ctrl && e.key.toLowerCase() === 'a') { e.preventDefault(); setSelected(new Set(order)); }
      else if (ctrl && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
      else if (ctrl && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) { e.preventDefault(); redo(); }
      else if (ctrl && e.key.toLowerCase() === 's') { e.preventDefault(); void flush(); }
      else if (e.altKey && e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
      else if (e.altKey && e.key === 'ArrowDown') { e.preventDefault(); move(1); }
      else if (!ctrl && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && order.length) {
        e.preventDefault();
        const cur = anchor ? order.indexOf(anchor) : -1;
        const next = order[Math.max(0, Math.min(order.length - 1, cur + (e.key === 'ArrowUp' ? -1 : 1)))];
        onSelect(next, e.shiftKey ? 'range' : 'single');
      } else if (e.key === 'Escape') setSelected(new Set());
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });

  /* -------------------------------- playback -------------------------------- */

  const play = async (dryRun = false) => {
    if (dryRun) { await attempt(() => api().playDraft(latest.current, { dryRun: true })); return; }
    await flush();
    await attempt(() => api().play(draft.id));
  };

  /* --------------------------------- derived -------------------------------- */

  const { segs, total } = useMemo(() => computeStartTimes(draft.actions), [draft.actions]);
  const startTimes = useMemo(() => new Map(segs.map((s) => [s.a.id, s.start])), [segs]);
  const conflicts = useMemo(() => {
    if (!settings || !draft.hotkey) return null;
    const peers = macros.filter((m) => m.profileId === draft.profileId && m.id !== draft.id);
    const c = findHotkeyConflicts([...peers, draft], settings).find((x) => hotkeysEqual(x.hotkey, draft.hotkey));
    return c ? c.owners.filter((o) => o !== draft.name).join(', ') : null;
  }, [macros, draft, settings]);
  const macroName = (id: string) => macros.find((m) => m.id === id)?.name;
  const pb = draft.playback;
  const setPb = (p: Partial<typeof pb>) => patchMacro({ playback: { ...pb, ...p } });

  return (
    <div className="flex h-full flex-col">
      {confirmNode}
      {/* Toolbar */}
      <div className="flex items-center gap-3 border-b border-line bg-panel px-5 py-2.5">
        <span className="h-7 w-1.5 rounded-full" style={{ background: draft.color }} />
        <input className="min-w-0 flex-1 bg-transparent text-[15px] font-semibold outline-none placeholder:text-dim" value={draft.name}
          onChange={(e) => patchMacro({ name: e.target.value })} placeholder="Macro name" />
        <span className={`text-[11px] ${saveState === 'error' ? 'text-bad' : 'text-dim'}`}>
          {saveState === 'saved' ? 'All changes saved' : saveState === 'error' ? 'Not saved' : 'Saving…'}
        </span>
        <div className="mx-1 h-5 w-px bg-line" />
        <IconButton title="Undo (Ctrl+Z)" onClick={undo} disabled={!history.current.past.length}><Undo2 size={15} /></IconButton>
        <IconButton title="Redo (Ctrl+Y)" onClick={redo} disabled={!history.current.future.length}><Redo2 size={15} /></IconButton>
        <div className="mx-1 h-5 w-px bg-line" />
        {run ? (
          <>
            {run.state === 'paused'
              ? <Button size="sm" icon={<Play size={13} />} onClick={() => attempt(() => api().resumeRun(run.runId))}>Resume</Button>
              : <Button size="sm" icon={<Pause size={13} />} onClick={() => attempt(() => api().pauseRun(run.runId))}>Pause</Button>}
            <Button size="sm" variant="danger" icon={<Square size={12} />} onClick={() => attempt(() => api().stopRun(run.runId))}>Stop</Button>
            <Badge tone={run.dryRun ? 'accent' : 'ok'}>{run.dryRun ? 'Simulating' : 'Playing'} · {run.iteration}{run.totalIterations ? `/${run.totalIterations}` : '/∞'}</Badge>
          </>
        ) : (
          <>
            <Button size="sm" variant="ghost" icon={<FlaskConical size={14} />} title="Step through without sending any input" onClick={() => play(true)} disabled={!draft.actions.length}>Simulate</Button>
            <Button size="sm" variant="primary" icon={<Play size={13} />} onClick={() => play(false)} disabled={!draft.actions.length}>Play</Button>
          </>
        )}
        <IconButton title="Export macro" onClick={async () => { await flush(); await attempt(() => api().exportMacros([draft.id])); }}><Download size={15} /></IconButton>
      </div>

      {/* Timeline */}
      <div className="border-b border-line bg-panel/60">
        <Timeline actions={draft.actions} selected={selected} runningId={runningId} onSelect={(id) => onSelect(id, 'single')} />
      </div>

      <div className="flex min-h-0 flex-1">
        {/* Action list */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center gap-1 border-b border-line px-3 py-1.5">
            <Button size="sm" variant="primary" icon={<Plus size={13} />} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAddMenu({ ref: null, x: r.left, y: r.bottom + 4 }); }}>Add action</Button>
            <div className="mx-1.5 h-4 w-px bg-line" />
            <IconButton title="Move up (Alt+↑)" onClick={() => move(-1)} disabled={!sel.length}><ArrowUp size={14} /></IconButton>
            <IconButton title="Move down (Alt+↓)" onClick={() => move(1)} disabled={!sel.length}><ArrowDown size={14} /></IconButton>
            <IconButton title="Duplicate (Ctrl+D)" onClick={duplicate} disabled={!sel.length}><CopyPlus size={14} /></IconButton>
            <IconButton title="Copy (Ctrl+C)" onClick={copy} disabled={!sel.length}><Copy size={14} /></IconButton>
            <IconButton title="Cut (Ctrl+X)" onClick={cut} disabled={!sel.length}><Scissors size={14} /></IconButton>
            <IconButton title="Paste (Ctrl+V)" onClick={() => void paste()}><ClipboardPaste size={14} /></IconButton>
            <IconButton title="Delete (Del)" onClick={del} disabled={!sel.length}><Trash2 size={14} /></IconButton>
            <div className="mx-1.5 h-4 w-px bg-line" />
            <Button size="sm" variant="ghost" icon={<Wand2 size={13} />} onClick={() => setTools(true)}>Tools</Button>
            <div className="ml-auto text-[11.5px] text-dim">
              {countActions(draft.actions)} actions · ≈ {fmtDuration(total)} per run{sel.length > 1 ? ` · ${sel.length} selected` : ''}
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-auto" onMouseDown={(e) => { if (e.target === e.currentTarget) setSelected(new Set()); }}>
            {draft.actions.length === 0 ? (
              <Empty icon={<Plus size={20} />} title="This macro is empty">
                Add actions with the button above, paste them, or <button className="text-accent hover:underline" onClick={() => go('recorder')}>record</button> a sequence.
              </Empty>
            ) : (
              <ActionTree root={draft.actions} selected={selected} runningId={runningId} collapsed={collapsed} startTimes={startTimes}
                compact={!!settings?.appearance.compactLists} onSelect={onSelect} onMove={onMove}
                onToggleCollapse={(id) => setCollapsed((c) => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n; })}
                onAddInside={(ref, el) => { const r = el.getBoundingClientRect(); setAddMenu({ ref, x: r.left, y: r.bottom + 4 }); }}
                macroName={macroName} dragIdsFor={dragIdsFor} />
            )}
          </div>
        </div>

        {/* Properties */}
        <aside className="flex w-[340px] shrink-0 flex-col border-l border-line bg-panel">
          <div className="flex gap-1 border-b border-line p-2">
            {(['action', 'macro'] as const).map((t) => (
              <button key={t} onClick={() => setTab(t)} className={`h-7 flex-1 rounded-md text-xs font-medium transition ${tab === t ? 'bg-panel3 text-ink' : 'text-mute hover:text-ink'}`}>
                {t === 'action' ? 'Action' : 'Macro settings'}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-auto p-4">
            {tab === 'action' && (single
              ? <ActionProperties action={single} macros={macros} currentMacroId={draft.id} onChange={(a) => {
                  // coalesce rapid edits of the same action into one undo step
                  const last = history.current.past[history.current.past.length - 1];
                  const prevSame = last && findAction(draft.actions, a.id) && lastEdited.current === a.id;
                  if (!prevSame) history.current.past.push(draft.actions);
                  history.current.future = [];
                  lastEdited.current = a.id;
                  setDraft((d) => ({ ...d, actions: replaceAction(d.actions, a.id, a) }));
                  scheduleSave();
                }} />
              : <div className="py-10 text-center text-[12.5px] text-mute">{sel.length > 1 ? `${sel.length} actions selected. Use the toolbar to move, duplicate or delete them.` : 'Select an action to edit its properties.'}</div>)}
            {tab === 'macro' && settings && (
              <div className="space-y-4">
                <Field label="Description"><textarea className="input h-16 py-2" value={draft.description} onChange={(e) => patchMacro({ description: e.target.value })} /></Field>
                <div className="grid grid-cols-[1fr_auto] items-end gap-2">
                  <Field label="Profile">
                    <select className="input" value={draft.profileId} onChange={(e) => patchMacro({ profileId: e.target.value })}>
                      {profiles.map((p) => <option key={p.id} value={p.id} className="bg-panel2">{p.name}</option>)}
                    </select>
                  </Field>
                  <Field label="Color"><input type="color" className="h-8 w-12 cursor-pointer rounded-lg border border-line bg-panel2 p-0.5" value={draft.color} onChange={(e) => patchMacro({ color: e.target.value })} /></Field>
                </div>
                <div className="space-y-3 rounded-lg border border-line bg-panel2/60 p-3">
                  <span className="label">Trigger</span>
                  <HotkeyInput value={draft.hotkey} onChange={(hotkey) => patchMacro({ hotkey })} conflict={conflicts} />
                  <Toggle checked={draft.hotkeyEnabled} onChange={(hotkeyEnabled) => patchMacro({ hotkeyEnabled })} label="Hotkey enabled" />
                  <Segmented value={draft.activation} onChange={(activation) => patchMacro({ activation })}
                    options={[{ value: 'press', label: 'Press' }, { value: 'toggle', label: 'Toggle' }, { value: 'hold', label: 'Hold' }]} />
                  <p className="text-[11.5px] text-dim">
                    {draft.activation === 'press' && 'Each press starts the macro (ignored while it is already running).'}
                    {draft.activation === 'toggle' && 'Press to start, press again to stop.'}
                    {draft.activation === 'hold' && 'Loops while the hotkey is held; stops the moment it is released.'}
                  </p>
                </div>
                <div className="space-y-3 rounded-lg border border-line bg-panel2/60 p-3">
                  <span className="label">Playback</span>
                  <Toggle checked={pb.repeatCount === 0} onChange={(v) => setPb({ repeatCount: v ? 0 : 1 })} label="Loop forever" description={`Until stopped or ${settings ? 'emergency stop' : ''}`} />
                  {pb.repeatCount !== 0 && <Field label="Repeat count"><NumberInput value={pb.repeatCount} min={1} max={1_000_000} suffix="×" onChange={(repeatCount) => setPb({ repeatCount })} /></Field>}
                  <Field label="Delay between repeats"><NumberInput value={pb.delayBetweenRepeatsMs} min={0} max={86_400_000} suffix="ms" onChange={(delayBetweenRepeatsMs) => setPb({ delayBetweenRepeatsMs })} /></Field>
                  <Field label={`Speed · ${pb.speed.toFixed(2)}×`}>
                    <input type="range" min={0.1} max={5} step={0.05} value={pb.speed} onChange={(e) => setPb({ speed: Number(e.target.value) })} className="w-full accent-[rgb(var(--accent))]" />
                    <div className="flex gap-1.5">{[0.5, 1, 2, 4].map((v) => <Button key={v} size="sm" variant={pb.speed === v ? 'secondary' : 'ghost'} onClick={() => setPb({ speed: v })}>{v}×</Button>)}</div>
                  </Field>
                  <Field label="Randomize all delays" hint="± percentage applied to every delay each run."><NumberInput value={pb.randomizePercent} min={0} max={100} suffix="%" onChange={(randomizePercent) => setPb({ randomizePercent })} /></Field>
                  <Field label="Max runtime" hint="Safety cap; 0 = unlimited."><NumberInput value={pb.maxRuntimeSec} min={0} max={604800} suffix="s" onChange={(maxRuntimeSec) => setPb({ maxRuntimeSec })} /></Field>
                  <div className="text-[11.5px] text-dim">≈ {fmtDuration(estimateDuration(draft.actions) / pb.speed)} per iteration at this speed.</div>
                </div>
                <Button variant="danger" className="w-full" icon={<Trash2 size={14} />} onClick={async () => {
                  if (!(await confirm(`Delete "${draft.name}"? This cannot be undone.`, { danger: true, confirmLabel: 'Delete' }))) return;
                  if (saveTimer.current) clearTimeout(saveTimer.current);
                  await attempt(() => api().deleteMacros([draft.id]), 'Macro deleted');
                  go('macros', null);
                }}>Delete macro</Button>
              </div>
            )}
          </div>
        </aside>
      </div>

      {addMenu && <AddMenu x={addMenu.x} y={addMenu.y} onClose={() => setAddMenu(null)} onPick={(t) => addAction(t, addMenu.ref)} />}

      <Modal open={tools} title="Macro tools" onClose={() => setTools(false)}>
        <div className="space-y-4">
          <div className="flex items-end gap-2">
            <Field label="Scale all delays" className="flex-1"><NumberInput value={scalePct} min={1} max={1000} suffix="%" onChange={setScalePct} /></Field>
            <Button onClick={() => { commit(mapAll(draft.actions, (a) => (a.type === 'delay' ? { ...a, ms: Math.round((a.ms * scalePct) / 100) } : a))); setTools(false); toast('Delays scaled', 'ok'); }}>Apply</Button>
          </div>
          <ToolRow title="Remove mouse movement" desc="Drop every Mouse Move action (keeps clicks) and merge the delays." onClick={() => { commit(mergeAdjacentDelays(mapAll(draft.actions, (a) => (a.type === 'mouseMove' ? null : a)))); setTools(false); }} />
          <ToolRow title="Merge key down/up into presses" desc="Turns quick Down → Up pairs of the same key into a single Key Press." onClick={() => { commit(mergeKeyPresses(draft.actions)); setTools(false); }} />
          <ToolRow title="Remove tiny delays" desc="Deletes delays shorter than 5 ms." onClick={() => { commit(mapAll(draft.actions, (a) => (a.type === 'delay' && a.ms < 5 ? null : a))); setTools(false); }} />
          <ToolRow title="Wrap selection in Repeat" desc="Selected actions (same level) become the body of a Repeat block." disabled={!sel.length}
            onClick={() => { const r = wrapIn(draft.actions, sel, 'repeat'); if (r) commit(r.root, [r.id]); else toast('Select actions at the same level', 'error'); setTools(false); }} />
          <ToolRow title="Wrap selection in If" desc="Run the selected actions only when a condition holds." disabled={!sel.length}
            onClick={() => { const r = wrapIn(draft.actions, sel, 'if'); if (r) commit(r.root, [r.id]); else toast('Select actions at the same level', 'error'); setTools(false); }} />
          <ToolRow title="Clear all actions" desc="Removes everything (undo is available)." danger onClick={() => { commit([], []); setTools(false); }} />
        </div>
      </Modal>
    </div>
  );
}

const lastEdited = { current: '' as string };

function ToolRow({ title, desc, onClick, disabled, danger }: { title: string; desc: string; onClick: () => void; disabled?: boolean; danger?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-lg border border-line bg-panel2/60 px-3 py-2.5">
      <div><div className="font-medium">{title}</div><div className="text-[11.5px] text-mute">{desc}</div></div>
      <Button size="sm" variant={danger ? 'danger' : 'secondary'} disabled={disabled} onClick={onClick}>Run</Button>
    </div>
  );
}

const CATEGORIES: { name: string; types: ActionType[] }[] = [
  { name: 'Keyboard', types: ['keyTap', 'keyDown', 'keyUp', 'text'] },
  { name: 'Mouse', types: ['mouseClick', 'mouseDown', 'mouseUp', 'mouseMove', 'scroll'] },
  { name: 'Timing', types: ['delay', 'waitFor'] },
  { name: 'Flow', types: ['repeat', 'while', 'if', 'runMacro', 'stop'] },
  { name: 'System', types: ['activateWindow'] },
];

function AddMenu({ x, y, onPick, onClose }: { x: number; y: number; onPick: (t: ActionType) => void; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  const left = Math.min(x, window.innerWidth - 470);
  const top = Math.min(y, window.innerHeight - 330);
  return (
    <div className="fixed inset-0 z-40" onMouseDown={onClose}>
      <div className="card absolute grid w-[460px] grid-cols-3 gap-3 p-3 shadow-2xl animate-in" style={{ left, top }} onMouseDown={(e) => e.stopPropagation()}>
        {CATEGORIES.map((c) => (
          <div key={c.name}>
            <div className="label mb-1 px-2">{c.name}</div>
            {c.types.map((t) => (
              <button key={t} onClick={() => onPick(t)} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12.5px] hover:bg-panel3">
                <span style={{ color: ACTION_COLORS[t] }}><ActionIcon type={t} size={13} /></span>{ACTION_META[t].label}
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
