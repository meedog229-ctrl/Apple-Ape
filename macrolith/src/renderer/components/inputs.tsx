import { useEffect, useState } from 'react';
import { Keyboard, Mouse, X } from 'lucide-react';
import { KEYS, MOUSE_BUTTONS, keyIdFromDomCode, keyLabel } from '../../shared/keys';
import { formatHotkey } from '../../shared/model';
import type { Hotkey } from '../../shared/types';
import { api, attempt } from '../lib/store';
import { IconButton } from './ui';

const GROUP_LABEL: Record<string, string> = {
  letter: 'Letters', digit: 'Digits', function: 'Function keys', modifier: 'Modifiers', navigation: 'Navigation',
  numpad: 'Numpad', symbol: 'Symbols', system: 'System',
};

export function KeySelect({ value, onChange, includeMouse = false }: { value: string; onChange: (v: string) => void; includeMouse?: boolean }) {
  const groups = new Map<string, typeof KEYS>();
  for (const k of KEYS) { if (!groups.has(k.group)) groups.set(k.group, []); groups.get(k.group)!.push(k); }
  return (
    <div className="flex gap-1.5">
      <select className="input flex-1" value={value} onChange={(e) => onChange(e.target.value)}>
        {[...groups.entries()].map(([g, ks]) => (
          <optgroup key={g} label={GROUP_LABEL[g]} className="bg-panel2">
            {ks.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
          </optgroup>
        ))}
        {includeMouse && (
          <optgroup label="Mouse" className="bg-panel2">
            {MOUSE_BUTTONS.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
          </optgroup>
        )}
      </select>
      <PressToSet onKey={onChange} />
    </div>
  );
}

/** Lets the user press a key inside the app to fill a key field (uses the DOM, not the global hook). */
function PressToSet({ onKey }: { onKey: (id: string) => void }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const h = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const id = keyIdFromDomCode(e.code);
      if (id) onKey(id);
      setArmed(false);
    };
    window.addEventListener('keydown', h, { capture: true, once: true });
    return () => window.removeEventListener('keydown', h, { capture: true });
  }, [armed, onKey]);
  return (
    <button type="button" onClick={() => setArmed(!armed)} title="Press a key to set"
      className={`h-8 shrink-0 rounded-lg border px-2 text-[11px] font-medium transition ${armed ? 'border-accent bg-accent/15 text-accent animate-pulse' : 'border-line bg-panel2 text-mute hover:text-ink'}`}>
      {armed ? 'Press…' : <Keyboard size={14} />}
    </button>
  );
}

export function HotkeyView({ hotkey, empty = 'None' }: { hotkey: Hotkey | null | undefined; empty?: string }) {
  if (!hotkey) return <span className="text-dim">{empty}</span>;
  const parts: string[] = [];
  if (hotkey.ctrl) parts.push('Ctrl');
  if (hotkey.alt) parts.push('Alt');
  if (hotkey.shift) parts.push('Shift');
  if (hotkey.win) parts.push('Win');
  parts.push(keyLabel(hotkey.key));
  const isMouse = MOUSE_BUTTONS.some((b) => b.id === hotkey.key);
  return (
    <span className="inline-flex items-center gap-1">
      {parts.map((p, i) => <span key={i} className="kbd">{i === parts.length - 1 && isMouse ? <Mouse size={11} className="mr-1" /> : null}{p}</span>)}
    </span>
  );
}

/**
 * Captures a global hotkey through the main-process hook, so mouse buttons 4/5 and keys that
 * the browser can't see (e.g. Pause, Scroll Lock) work.
 */
export function HotkeyInput({ value, onChange, allowClear = true, conflict }: {
  value: Hotkey | null; onChange: (h: Hotkey | null) => void; allowClear?: boolean; conflict?: string | null;
}) {
  const [capturing, setCapturing] = useState(false);
  useEffect(() => () => { if (capturing) void api().cancelHotkeyCapture(); }, [capturing]);
  const start = async () => {
    if (capturing) { await api().cancelHotkeyCapture(); return; }
    setCapturing(true);
    const h = await attempt(() => api().captureHotkey());
    setCapturing(false);
    if (h) onChange(h);
  };
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-1.5">
        <button type="button" onClick={start} title={formatHotkey(value)}
          className={`flex h-8 flex-1 items-center justify-between rounded-lg border px-2.5 text-left transition ${capturing ? 'border-accent bg-accent/10 ring-2 ring-accent/25' : conflict ? 'border-warn/50 bg-panel2' : 'border-line bg-panel2 hover:border-[#323a4d]'}`}>
          {capturing ? <span className="text-accent">Press a key or mouse button… <span className="text-dim">(Esc cancels)</span></span> : <HotkeyView hotkey={value} empty="Click to assign" />}
        </button>
        {allowClear && value && !capturing && <IconButton title="Clear hotkey" onClick={() => onChange(null)}><X size={14} /></IconButton>}
      </div>
      {conflict && <span className="text-[11px] text-warn">Also used by: {conflict}</span>}
    </div>
  );
}
