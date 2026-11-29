import { useMemo, useState } from 'react';
import { Copy, Download, LayoutGrid, List, Pencil, Play, Plus, Search, Square, Trash2, Upload, Library } from 'lucide-react';
import { countActions, estimateDuration, newMacro } from '../../shared/model';
import { HotkeyView } from '../components/inputs';
import { Badge, Button, Empty, IconButton, PageHeader, Segmented, Select, useConfirm } from '../components/ui';
import { fmtDuration, fmtRelative } from '../lib/format';
import { api, attempt, useStore } from '../lib/store';

type Sort = 'name' | 'updated' | 'used';

export function MacrosPage() {
  const { macros, profiles, settings, runs, go } = useStore();
  const [q, setQ] = useState('');
  const [profile, setProfile] = useState<string>('all');
  const [sort, setSort] = useState<Sort>('updated');
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const { confirm, node } = useConfirm();

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const out = macros.filter((m) => (profile === 'all' || m.profileId === profile) && (!needle || m.name.toLowerCase().includes(needle) || m.description.toLowerCase().includes(needle)));
    out.sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name) : sort === 'used' ? (b.lastRunAt ?? 0) - (a.lastRunAt ?? 0) : b.updatedAt - a.updatedAt);
    return out;
  }, [macros, q, profile, sort]);

  if (!settings) return null;
  const pname = (id: string) => profiles.find((p) => p.id === id)?.name ?? '—';
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const create = async () => {
    const m = await attempt(() => api().saveMacro(newMacro(profile === 'all' ? settings.activeProfileId : profile)));
    if (m) go('editor', m.id);
  };
  const delSelected = async () => {
    if (!(await confirm(`Delete ${sel.size} macro${sel.size === 1 ? '' : 's'}? This cannot be undone.`, { danger: true, confirmLabel: 'Delete' }))) return;
    await attempt(() => api().deleteMacros([...sel]), 'Deleted');
    setSel(new Set());
  };
  const importFiles = async () => {
    const r = await attempt(() => api().importMacros(profile === 'all' ? settings.activeProfileId : profile));
    if (r) useStore.getState().toast(`Imported ${r.imported} macro${r.imported === 1 ? '' : 's'}${r.profiles ? ` and ${r.profiles} profile(s)` : ''}`, 'ok');
  };

  return (
    <>
      {node}
      <PageHeader title="My Macros" subtitle={`${macros.length} macros across ${profiles.length} profiles`}
        actions={<>
          <Button icon={<Upload size={14} />} onClick={importFiles}>Import</Button>
          <Button variant="primary" icon={<Plus size={15} />} onClick={create}>New macro</Button>
        </>} />

      <div className="mb-4 flex items-center gap-2">
        <div className="relative flex-1">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-dim" />
          <input className="input pl-8" placeholder="Search macros…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Select className="w-44" value={profile} onChange={setProfile} options={[{ value: 'all', label: 'All profiles' }, ...profiles.map((p) => ({ value: p.id, label: p.name }))]} />
        <Select className="w-40" value={sort} onChange={setSort} options={[{ value: 'updated', label: 'Recently edited' }, { value: 'used', label: 'Recently used' }, { value: 'name', label: 'Name' }]} />
        <Segmented value={view} onChange={setView} options={[{ value: 'grid', label: <LayoutGrid size={13} /> }, { value: 'list', label: <List size={13} /> }]} />
      </div>

      {sel.size > 0 && (
        <div className="mb-3 flex items-center gap-2 rounded-lg border border-accent/30 bg-accent/10 px-3 py-2 animate-in">
          <span className="text-[12.5px]">{sel.size} selected</span>
          <Button size="sm" icon={<Download size={13} />} onClick={() => attempt(() => api().exportMacros([...sel]))}>Export</Button>
          <Button size="sm" variant="danger" icon={<Trash2 size={13} />} onClick={delSelected}>Delete</Button>
          <Button size="sm" variant="ghost" onClick={() => setSel(new Set(list.map((m) => m.id)))}>Select all</Button>
          <Button size="sm" variant="ghost" onClick={() => setSel(new Set())}>Clear</Button>
        </div>
      )}

      {list.length === 0 ? (
        <div className="card"><Empty icon={<Library size={20} />} title={macros.length ? 'No macros match' : 'No macros yet'}>{macros.length ? 'Try another search or profile.' : 'Record your first macro or build one in the editor.'}</Empty></div>
      ) : view === 'grid' ? (
        <div className="grid grid-cols-3 gap-3">
          {list.map((m) => {
            const run = runs.find((r) => r.macroId === m.id);
            return (
              <div key={m.id} className={`card group relative flex flex-col overflow-hidden transition hover:border-[#323a4d] ${sel.has(m.id) ? 'ring-1 ring-accent' : ''}`}>
                <div className="h-1" style={{ background: m.color }} />
                <div className="flex flex-1 flex-col p-4">
                  <div className="flex items-start gap-2">
                    <input type="checkbox" checked={sel.has(m.id)} onChange={() => toggle(m.id)} className="mt-1 accent-[rgb(var(--accent))]" />
                    <button className="min-w-0 flex-1 text-left" onClick={() => go('editor', m.id)}>
                      <div className="truncate font-semibold hover:text-accent">{m.name}</div>
                      <div className="line-clamp-2 min-h-[32px] text-[11.5px] text-mute">{m.description || 'No description'}</div>
                    </button>
                    {run && <Badge tone="ok">running</Badge>}
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px]">
                    <Badge>{pname(m.profileId)}</Badge>
                    <Badge>{countActions(m.actions)} actions</Badge>
                    <Badge>{m.playback.repeatCount === 0 ? '∞ loop' : `${m.playback.repeatCount}×`}</Badge>
                    {m.playback.speed !== 1 && <Badge tone="accent">{m.playback.speed}×</Badge>}
                  </div>
                  <div className="mt-3 flex items-center justify-between border-t border-line pt-3">
                    <div className={m.hotkeyEnabled ? '' : 'opacity-40'}><HotkeyView hotkey={m.hotkey} empty="No hotkey" /></div>
                    <div className="flex gap-0.5">
                      {run ? <IconButton title="Stop" onClick={() => attempt(() => api().stopRun(run.runId))}><Square size={13} /></IconButton>
                        : <IconButton title="Play" onClick={() => attempt(() => api().play(m.id))}><Play size={14} /></IconButton>}
                      <IconButton title="Edit" onClick={() => go('editor', m.id)}><Pencil size={13} /></IconButton>
                      <IconButton title="Duplicate" onClick={() => attempt(() => api().duplicateMacro(m.id), 'Duplicated')}><Copy size={13} /></IconButton>
                      <IconButton title="Export" onClick={() => attempt(() => api().exportMacros([m.id]))}><Download size={13} /></IconButton>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="card overflow-hidden">
          <table className="w-full text-[12.5px]">
            <thead className="border-b border-line bg-panel2 text-left">
              <tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:font-medium [&>th]:text-mute">
                <th className="w-8" /><th>Name</th><th>Profile</th><th>Hotkey</th><th>Mode</th><th>Length</th><th>Last used</th><th className="w-28" />
              </tr>
            </thead>
            <tbody>
              {list.map((m) => {
                const run = runs.find((r) => r.macroId === m.id);
                return (
                  <tr key={m.id} className="border-b border-line/60 hover:bg-panel2/60 [&>td]:px-3 [&>td]:py-2">
                    <td><input type="checkbox" checked={sel.has(m.id)} onChange={() => toggle(m.id)} className="accent-[rgb(var(--accent))]" /></td>
                    <td><button className="flex items-center gap-2 font-medium hover:text-accent" onClick={() => go('editor', m.id)}><span className="h-3 w-1 rounded" style={{ background: m.color }} />{m.name}</button></td>
                    <td className="text-mute">{pname(m.profileId)}</td>
                    <td className={m.hotkeyEnabled ? '' : 'opacity-40'}><HotkeyView hotkey={m.hotkey} /></td>
                    <td className="text-mute">{m.activation}</td>
                    <td className="font-mono text-mute">{fmtDuration(estimateDuration(m.actions))}</td>
                    <td className="text-mute">{fmtRelative(m.lastRunAt)}</td>
                    <td className="text-right">
                      {run ? <IconButton title="Stop" onClick={() => attempt(() => api().stopRun(run.runId))}><Square size={13} /></IconButton>
                        : <IconButton title="Play" onClick={() => attempt(() => api().play(m.id))}><Play size={14} /></IconButton>}
                      <IconButton title="Duplicate" onClick={() => attempt(() => api().duplicateMacro(m.id), 'Duplicated')}><Copy size={13} /></IconButton>
                      <IconButton title="Export" onClick={() => attempt(() => api().exportMacros([m.id]))}><Download size={13} /></IconButton>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
