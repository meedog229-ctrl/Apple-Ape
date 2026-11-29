import { useState, type ReactNode } from 'react';
import { Briefcase, Check, Download, Gamepad2, Pencil, Plus, Trash2, User, Star, FolderKanban } from 'lucide-react';
import { findHotkeyConflicts, formatHotkey, newProfile } from '../../shared/model';
import type { Profile } from '../../shared/types';
import { Badge, Button, Field, Modal, NumberInput, PageHeader, Select } from '../components/ui';
import { api, attempt, useStore } from '../lib/store';

const ICONS: Record<string, ReactNode> = {
  gamepad: <Gamepad2 size={18} />, briefcase: <Briefcase size={18} />, user: <User size={18} />, star: <Star size={18} />, folder: <FolderKanban size={18} />,
};

export function ProfilesPage() {
  const { profiles, macros, settings } = useStore();
  const [edit, setEdit] = useState<Profile | null>(null);
  const [del, setDel] = useState<Profile | null>(null);
  const [moveTo, setMoveTo] = useState<string>('__delete');
  if (!settings) return null;

  return (
    <>
      <PageHeader title="Profiles" subtitle="Each profile has its own macros and hotkeys. Only the active profile's hotkeys are live."
        actions={<Button variant="primary" icon={<Plus size={15} />} onClick={() => setEdit(newProfile('New profile'))}>New profile</Button>} />

      <div className="grid grid-cols-3 gap-4">
        {profiles.map((p) => {
          const pm = macros.filter((m) => m.profileId === p.id);
          const active = p.id === settings.activeProfileId;
          const conflicts = findHotkeyConflicts(pm, settings);
          return (
            <div key={p.id} className={`card flex flex-col p-5 transition ${active ? 'shadow-glow border-accent/40' : ''}`}>
              <div className="flex items-start gap-3">
                <div className={`flex h-11 w-11 items-center justify-center rounded-xl ${active ? 'bg-accent text-white' : 'bg-panel3 text-mute'}`}>{ICONS[p.icon] ?? ICONS.folder}</div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2"><span className="truncate text-[15px] font-semibold">{p.name}</span>{active && <Badge tone="accent">Active</Badge>}</div>
                  <div className="truncate text-[12px] text-mute">{p.description || 'No description'}</div>
                </div>
              </div>
              <div className="mt-4 grid grid-cols-3 gap-2 text-center">
                <div className="rounded-lg bg-panel2 py-2"><div className="text-lg font-semibold">{pm.length}</div><div className="text-[10.5px] text-mute">macros</div></div>
                <div className="rounded-lg bg-panel2 py-2"><div className="text-lg font-semibold">{pm.filter((m) => m.hotkey && m.hotkeyEnabled).length}</div><div className="text-[10.5px] text-mute">hotkeys</div></div>
                <div className="rounded-lg bg-panel2 py-2"><div className="text-lg font-semibold">{p.speedMultiplier}×</div><div className="text-[10.5px] text-mute">speed</div></div>
              </div>
              {p.autoActivateProcesses && <div className="mt-3 truncate text-[11.5px] text-mute">Auto-activates for: <span className="text-ink">{p.autoActivateProcesses}</span></div>}
              {conflicts.length > 0 && (
                <div className="mt-3 rounded-lg border border-warn/30 bg-warn/10 px-3 py-2 text-[11.5px] text-warn">
                  {conflicts.map((c) => <div key={formatHotkey(c.hotkey)}>{formatHotkey(c.hotkey)}: {c.owners.join(', ')}</div>)}
                </div>
              )}
              <div className="mt-4 flex items-center gap-1.5 border-t border-line pt-3">
                <Button size="sm" variant={active ? 'secondary' : 'primary'} disabled={active} icon={<Check size={13} />} onClick={() => attempt(() => api().activateProfile(p.id))}>{active ? 'Active' : 'Activate'}</Button>
                <Button size="sm" variant="ghost" icon={<Pencil size={13} />} onClick={() => setEdit(p)}>Edit</Button>
                <Button size="sm" variant="ghost" icon={<Download size={13} />} onClick={() => attempt(() => api().exportProfile(p.id))}>Export</Button>
                <Button size="sm" variant="ghost" className="ml-auto" icon={<Trash2 size={13} />} disabled={profiles.length <= 1} onClick={() => { setDel(p); setMoveTo(profiles.find((x) => x.id !== p.id)!.id); }} />
              </div>
            </div>
          );
        })}
      </div>

      <Modal open={!!edit} title={edit && profiles.some((p) => p.id === edit.id) ? 'Edit profile' : 'New profile'} onClose={() => setEdit(null)}
        footer={<><Button variant="ghost" onClick={() => setEdit(null)}>Cancel</Button><Button variant="primary" onClick={async () => { if (edit && await attempt(() => api().saveProfile(edit), 'Profile saved')) setEdit(null); }}>Save</Button></>}>
        {edit && (
          <div className="space-y-4">
            <Field label="Name"><input className="input" autoFocus value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label="Description"><input className="input" value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></Field>
            <Field label="Icon">
              <div className="flex gap-2">
                {Object.entries(ICONS).map(([k, icon]) => (
                  <button key={k} onClick={() => setEdit({ ...edit, icon: k })} className={`flex h-10 w-10 items-center justify-center rounded-lg border transition ${edit.icon === k ? 'border-accent bg-accent/15 text-accent' : 'border-line bg-panel2 text-mute hover:text-ink'}`}>{icon}</button>
                ))}
              </div>
            </Field>
            <Field label="Speed multiplier" hint="Applied on top of each macro's own speed.">
              <NumberInput value={edit.speedMultiplier} min={0.1} max={10} step={0.1} suffix="×" onChange={(speedMultiplier) => setEdit({ ...edit, speedMultiplier })} />
            </Field>
            <Field label="Auto-activate when these programs are focused" hint="Comma separated process names, e.g. game.exe, launcher.exe">
              <input className="input" value={edit.autoActivateProcesses} placeholder="game.exe" onChange={(e) => setEdit({ ...edit, autoActivateProcesses: e.target.value })} />
            </Field>
          </div>
        )}
      </Modal>

      <Modal open={!!del} title={`Delete “${del?.name}”`} onClose={() => setDel(null)}
        footer={<><Button variant="ghost" onClick={() => setDel(null)}>Cancel</Button><Button variant="danger" onClick={async () => { if (!del) return; await attempt(() => api().deleteProfile(del.id, moveTo === '__delete' ? null : moveTo), 'Profile deleted'); setDel(null); }}>Delete profile</Button></>}>
        <Field label="What should happen to its macros?">
          <Select value={moveTo} onChange={setMoveTo} options={[...profiles.filter((p) => p.id !== del?.id).map((p) => ({ value: p.id, label: `Move to ${p.name}` })), { value: '__delete', label: 'Delete them too' }]} />
        </Field>
      </Modal>
    </>
  );
}
