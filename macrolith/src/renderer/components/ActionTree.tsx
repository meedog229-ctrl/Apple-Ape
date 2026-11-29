import { useRef, useState, type DragEvent, type MouseEvent } from 'react';
import { ChevronDown, ChevronRight, GripVertical, Plus } from 'lucide-react';
import { ACTION_META, childLists, describeAction, type ContainerRef } from '../../shared/model';
import type { Action } from '../../shared/types';
import { ActionIcon, ACTION_COLORS } from './actionIcon';

export type SelectMode = 'single' | 'toggle' | 'range';

interface Props {
  root: Action[];
  selected: Set<string>;
  runningId: string | null;
  collapsed: Set<string>;
  startTimes: Map<string, number>;
  compact: boolean;
  onSelect: (id: string, mode: SelectMode) => void;
  onMove: (dragIds: string[] | null, ref: ContainerRef, index: number) => void;
  onToggleCollapse: (id: string) => void;
  onAddInside: (ref: ContainerRef, anchor: HTMLElement) => void;
  macroName: (id: string) => string | undefined;
  dragIdsFor: (id: string) => string[];
}

type DropHint = { key: string; pos: 'before' | 'after' | 'inside' } | null;

export function ActionTree(p: Props) {
  const [hint, setHint] = useState<DropHint>(null);
  const dragging = useRef<string[] | null>(null);

  const onDragStart = (e: DragEvent, id: string) => {
    dragging.current = p.dragIdsFor(id);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', id);
  };
  const onDragEnd = () => { dragging.current = null; setHint(null); };

  const rowDragOver = (e: DragEvent, a: Action) => {
    if (!dragging.current) return;
    e.preventDefault();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const pos = e.clientY - r.top < r.height / 2 ? 'before' : 'after';
    if (hint?.key !== a.id || hint.pos !== pos) setHint({ key: a.id, pos });
  };
  const rowDrop = (e: DragEvent, ref: ContainerRef, index: number) => {
    e.preventDefault();
    const pos = hint?.pos ?? 'after';
    p.onMove(dragging.current, ref, pos === 'before' ? index : index + 1);
    onDragEnd();
  };
  const zoneKey = (ref: ContainerRef) => `zone:${ref.parentId}:${ref.slot}`;

  const renderList = (list: Action[], ref: ContainerRef, depth: number) => (
    <>
      {list.map((a, index) => {
        const sel = p.selected.has(a.id);
        const blocks = childLists(a);
        const isCollapsed = p.collapsed.has(a.id);
        const t = p.startTimes.get(a.id);
        return (
          <div key={a.id}>
            <div
              draggable
              onDragStart={(e) => onDragStart(e, a.id)}
              onDragEnd={onDragEnd}
              onDragOver={(e) => rowDragOver(e, a)}
              onDragLeave={() => setHint(null)}
              onDrop={(e) => rowDrop(e, ref, index)}
              onMouseDown={(e: MouseEvent) => {
                if (e.button !== 0) return;
                p.onSelect(a.id, e.shiftKey ? 'range' : e.ctrlKey || e.metaKey ? 'toggle' : 'single');
              }}
              data-action-id={a.id}
              className={`group relative flex cursor-default items-center gap-2 border-b border-line/40 pr-3 transition-colors ${p.compact ? 'h-7' : 'h-9'} ${sel ? 'bg-accent/15' : 'hover:bg-panel3/60'} ${a.disabled ? 'opacity-45' : ''} ${p.runningId === a.id ? 'ring-1 ring-inset ring-ok/60 bg-ok/10' : ''}`}
              style={{ paddingLeft: 8 + depth * 22, ...(sel ? { background: 'rgb(var(--accent) / 0.14)' } : {}) }}
            >
              {hint?.key === a.id && <div className={`pointer-events-none absolute left-0 right-0 h-0.5 bg-accent ${hint.pos === 'before' ? 'top-0' : 'bottom-0'}`} />}
              <GripVertical size={13} className="shrink-0 cursor-grab text-dim opacity-0 group-hover:opacity-100" />
              <span className="w-9 shrink-0 text-right font-mono text-[11px] text-dim">{index + 1}</span>
              {blocks.length > 0 ? (
                <button className="text-mute hover:text-ink" onMouseDown={(e) => e.stopPropagation()} onClick={() => p.onToggleCollapse(a.id)}>
                  {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                </button>
              ) : <span className="w-[14px]" />}
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded" style={{ color: ACTION_COLORS[a.type], background: `${ACTION_COLORS[a.type]}1c` }}>
                <ActionIcon type={a.type} size={12} />
              </span>
              <span className="w-28 shrink-0 truncate font-medium">{ACTION_META[a.type].label}</span>
              <span className={`min-w-0 flex-1 truncate ${a.type === 'delay' ? 'font-mono text-warn/90' : 'text-mute'}`}>{describeAction(a, p.macroName)}</span>
              {a.comment && <span className="max-w-[30%] truncate text-[11px] italic text-dim">{a.comment}</span>}
              {t !== undefined && depth === 0 && <span className="w-16 shrink-0 text-right font-mono text-[10.5px] text-dim">{(t / 1000).toFixed(3)}s</span>}
            </div>
            {!isCollapsed && blocks.map((b) => {
              const cref: ContainerRef = { parentId: a.id, slot: b.slot };
              const zk = zoneKey(cref);
              return (
                <div key={b.slot} className="relative">
                  <div className="pointer-events-none absolute bottom-0 top-0 w-px bg-line" style={{ left: 8 + depth * 22 + 66 }} />
                  {a.type === 'if' && (
                    <div className="flex h-6 items-center text-[10.5px] font-semibold uppercase tracking-wider text-dim" style={{ paddingLeft: 8 + (depth + 1) * 22 + 52 }}>
                      {b.slot === 'then' ? 'Then' : 'Else'}
                    </div>
                  )}
                  {renderList(b.list, cref, depth + 1)}
                  <div
                    onDragOver={(e) => { if (!dragging.current) return; e.preventDefault(); if (hint?.key !== zk) setHint({ key: zk, pos: 'inside' }); }}
                    onDragLeave={() => setHint(null)}
                    onDrop={(e) => { e.preventDefault(); p.onMove(dragging.current, cref, b.list.length); onDragEnd(); }}
                    className={`flex h-7 items-center border-b border-line/30 text-[11.5px] transition ${hint?.key === zk ? 'bg-accent/10' : ''}`}
                    style={{ paddingLeft: 8 + (depth + 1) * 22 + 52 }}
                  >
                    <button className="flex items-center gap-1 text-dim hover:text-accent" onClick={(e) => p.onAddInside(cref, e.currentTarget)}>
                      <Plus size={12} /> {b.list.length ? 'Add' : `Add action ${a.type === 'if' ? `(${b.slot})` : 'inside'}`}
                    </button>
                    {hint?.key === zk && <span className="ml-3 text-accent">Drop here</span>}
                  </div>
                </div>
              );
            })}
          </div>
        );
      })}
    </>
  );

  return (
    <div className="text-[12.5px]">
      {renderList(p.root, { parentId: null, slot: 'children' }, 0)}
      <div
        className={`h-16 ${hint?.key === 'zone:root' ? 'bg-accent/10' : ''}`}
        onDragOver={(e) => { if (!dragging.current) return; e.preventDefault(); setHint({ key: 'zone:root', pos: 'inside' }); }}
        onDragLeave={() => setHint(null)}
        onDrop={(e) => { e.preventDefault(); p.onMove(dragging.current, { parentId: null, slot: 'children' }, p.root.length); onDragEnd(); }}
      />
    </div>
  );
}
