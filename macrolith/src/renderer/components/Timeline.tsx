import { useMemo } from 'react';
import { ACTION_META, describeAction, estimateDuration } from '../../shared/model';
import type { Action } from '../../shared/types';
import { ACTION_COLORS } from './actionIcon';

interface Seg { a: Action; start: number; dur: number }

/** Top-level start time of each action (ms, speed 1, loops expanded by estimate). */
export function computeStartTimes(actions: Action[]): { segs: Seg[]; total: number } {
  let t = 0;
  const segs: Seg[] = [];
  for (const a of actions) {
    const dur = a.disabled ? 0 : a.type === 'delay' ? a.ms : estimateDuration([a]);
    segs.push({ a, start: t, dur });
    t += dur;
  }
  return { segs, total: t };
}

export function Timeline({ actions, selected, runningId, onSelect }: {
  actions: Action[]; selected: Set<string>; runningId: string | null; onSelect: (id: string) => void;
}) {
  const { segs, total } = useMemo(() => computeStartTimes(actions), [actions]);
  const span = Math.max(total, 1);
  const ticks = useMemo(() => {
    const target = 8;
    const raw = span / target;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
    const out: number[] = [];
    for (let v = 0; v <= span + 0.001; v += step) out.push(v);
    return out;
  }, [span]);

  if (!actions.length) {
    return <div className="flex h-[74px] items-center justify-center text-[12px] text-dim">Timeline appears once the macro has actions</div>;
  }

  return (
    <div className="relative h-[74px] select-none px-4 pt-1">
      <div className="relative h-4">
        {ticks.map((v) => (
          <div key={v} className="absolute top-0 -translate-x-1/2 font-mono text-[10px] text-dim" style={{ left: `${(v / span) * 100}%` }}>
            {v >= 1000 ? `${(v / 1000).toFixed(v % 1000 ? 1 : 0)}s` : `${Math.round(v)}ms`}
          </div>
        ))}
      </div>
      <div className="relative mt-1 h-11 overflow-hidden rounded-lg border border-line bg-panel2">
        {ticks.map((v) => <div key={v} className="absolute bottom-0 top-0 w-px bg-line/60" style={{ left: `${(v / span) * 100}%` }} />)}
        {segs.map(({ a, start, dur }) => {
          const left = (start / span) * 100;
          const isSel = selected.has(a.id);
          const isRun = runningId === a.id;
          const title = `${ACTION_META[a.type].label}: ${describeAction(a)} @ ${(start / 1000).toFixed(3)}s`;
          if (a.type === 'delay') {
            return (
              <div key={a.id} title={title} onClick={() => onSelect(a.id)}
                className={`absolute top-[18px] h-[8px] rounded-sm transition ${isSel ? 'bg-warn/70' : 'bg-warn/20 hover:bg-warn/40'}`}
                style={{ left: `${left}%`, width: `max(2px, ${(dur / span) * 100}%)` }} />
            );
          }
          if (dur > 0) {
            return (
              <div key={a.id} title={title} onClick={() => onSelect(a.id)}
                className={`absolute top-1 bottom-1 rounded-md border px-1.5 text-[10px] font-medium leading-[34px] text-ink/80 overflow-hidden whitespace-nowrap ${isSel ? 'ring-1 ring-accent' : ''} ${isRun ? 'ring-1 ring-ok' : ''}`}
                style={{ left: `${left}%`, width: `max(4px, ${(dur / span) * 100}%)`, background: `${ACTION_COLORS[a.type]}26`, borderColor: `${ACTION_COLORS[a.type]}55` }}>
                {ACTION_META[a.type].label}
              </div>
            );
          }
          return (
            <div key={a.id} title={title} onClick={() => onSelect(a.id)}
              className={`absolute top-1.5 bottom-1.5 w-[3px] -translate-x-1/2 cursor-pointer rounded-full transition hover:scale-x-150 ${isSel ? 'ring-2 ring-accent' : ''} ${isRun ? 'ring-2 ring-ok' : ''}`}
              style={{ left: `${left}%`, background: ACTION_COLORS[a.type], opacity: a.disabled ? 0.3 : 1 }} />
          );
        })}
      </div>
    </div>
  );
}
