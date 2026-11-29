import { childLists, cloneWithNewIds, isDescendant, locate, uid, type ContainerRef, type Slot } from '../../shared/model';
import type { Action } from '../../shared/types';

/** Immutable helpers for the editor. All return a new root. */

function mapContainers(list: Action[], fn: (list: Action[], ref: ContainerRef) => Action[], ref: ContainerRef = { parentId: null, slot: 'children' }): Action[] {
  const mapped = fn(list, ref).map((a) => {
    if (a.type === 'repeat' || a.type === 'while') return { ...a, children: mapContainers(a.children, fn, { parentId: a.id, slot: 'children' }) };
    if (a.type === 'if') return { ...a, then: mapContainers(a.then, fn, { parentId: a.id, slot: 'then' }), else: mapContainers(a.else, fn, { parentId: a.id, slot: 'else' }) };
    return a;
  });
  return mapped;
}

const sameRef = (a: ContainerRef, b: ContainerRef) => a.parentId === b.parentId && (a.parentId === null || a.slot === b.slot);

export function insertAt(root: Action[], ref: ContainerRef, index: number, items: Action[]): Action[] {
  return mapContainers(root, (list, r) => {
    if (!sameRef(r, ref)) return list;
    const copy = list.slice();
    copy.splice(Math.max(0, Math.min(index, copy.length)), 0, ...items);
    return copy;
  });
}

export function updateAction(root: Action[], id: string, patch: Partial<Action>): Action[] {
  return mapContainers(root, (list) => list.map((a) => (a.id === id ? ({ ...a, ...patch } as Action) : a)));
}

export function replaceAction(root: Action[], id: string, next: Action): Action[] {
  return mapContainers(root, (list) => list.map((a) => (a.id === id ? next : a)));
}

export function removeIds(root: Action[], ids: Set<string>): Action[] {
  return mapContainers(root, (list) => list.filter((a) => !ids.has(a.id)));
}

/** Only the outermost selected actions (children of selected blocks are implied). */
export function topLevelSelection(root: Action[], ids: Set<string>): string[] {
  const order = flatten(root).map((f) => f.action.id);
  return order.filter((id) => ids.has(id) && ![...ids].some((other) => other !== id && isDescendant(root, other, id)));
}

export function collect(root: Action[], ids: string[]): Action[] {
  return ids.map((id) => locate(root, id)?.container[locate(root, id)!.index]).filter((a): a is Action => !!a);
}

/** Move actions to `ref` at `index` (index is in the target list *before* removal). */
export function moveActions(root: Action[], ids: string[], ref: ContainerRef, index: number): Action[] {
  if (ref.parentId && ids.some((id) => id === ref.parentId || isDescendant(root, id, ref.parentId!))) return root; // can't drop into itself
  const items = collect(root, ids);
  const target = ref.parentId === null ? root : childLists(locate(root, ref.parentId)!.container[locate(root, ref.parentId)!.index]).find((c) => c.slot === ref.slot)!.list;
  let adjusted = index;
  for (let i = 0; i < Math.min(index, target.length); i++) if (ids.includes(target[i].id)) adjusted--;
  const without = removeIds(root, new Set(ids));
  return insertAt(without, ref, adjusted, items);
}

export function moveBy(root: Action[], ids: string[], dir: -1 | 1): Action[] {
  if (!ids.length) return root;
  const first = locate(root, ids[0]);
  if (!first) return root;
  // all must share the container
  if (!ids.every((id) => { const l = locate(root, id); return l && sameRef(l.ref, first.ref); })) return root;
  const idxs = ids.map((id) => locate(root, id)!.index).sort((a, b) => a - b);
  const min = idxs[0], max = idxs[idxs.length - 1];
  if (dir === -1 && min === 0) return root;
  if (dir === 1 && max === first.container.length - 1) return root;
  const target = dir === -1 ? min - 1 : max + 2;
  return moveActions(root, ids, first.ref, target);
}

export function duplicate(root: Action[], ids: string[]): { root: Action[]; newIds: string[] } {
  if (!ids.length) return { root, newIds: [] };
  const last = locate(root, ids[ids.length - 1])!;
  const copies = collect(root, ids).map((a) => cloneWithNewIds(a));
  return { root: insertAt(root, last.ref, last.index + 1, copies), newIds: copies.map((c) => c.id) };
}

export interface FlatRow { action: Action; depth: number; ref: ContainerRef; index: number }

export function flatten(root: Action[], collapsed: Set<string> = new Set()): FlatRow[] {
  const out: FlatRow[] = [];
  const rec = (list: Action[], depth: number, ref: ContainerRef) => {
    list.forEach((a, index) => {
      out.push({ action: a, depth, ref, index });
      if (collapsed.has(a.id)) return;
      for (const c of childLists(a)) rec(c.list, depth + 1, { parentId: a.id, slot: c.slot });
    });
  };
  rec(root, 0, { parentId: null, slot: 'children' });
  return out;
}

export function wrapIn(root: Action[], ids: string[], kind: 'repeat' | 'if'): { root: Action[]; id: string } | null {
  if (!ids.length) return null;
  const first = locate(root, ids[0]);
  if (!first || !ids.every((id) => { const l = locate(root, id); return l && sameRef(l.ref, first.ref); })) return null;
  const items = collect(root, ids);
  const id = uid('a_');
  const block: Action = kind === 'repeat'
    ? { id, type: 'repeat', count: 2, children: items }
    : { id, type: 'if', condition: { kind: 'pixelColor', x: 0, y: 0, color: '#ffffff', tolerance: 10 }, then: items, else: [] };
  const index = Math.min(...ids.map((i) => locate(root, i)!.index));
  const without = removeIds(root, new Set(ids));
  return { root: insertAt(without, first.ref, index, [block]), id };
}

/** Bulk timing/cleanup tools. */
export function mapAll(root: Action[], fn: (a: Action) => Action | null): Action[] {
  return mapContainers(root, (list) => list.map(fn).filter((a): a is Action => a !== null));
}

/** Collapse "Key Down X, (delay ≤ maxGap), Key Up X" into a single Key Press. */
export function mergeKeyPresses(root: Action[], maxGap = 60): Action[] {
  return mapContainers(root, (list) => {
    const out: Action[] = [];
    for (let i = 0; i < list.length; i++) {
      const a = list[i], b = list[i + 1], c = list[i + 2];
      if (a.type === 'keyDown' && b?.type === 'keyUp' && b.key === a.key) { out.push({ id: a.id, type: 'keyTap', key: a.key }); i += 1; continue; }
      if (a.type === 'keyDown' && b?.type === 'delay' && b.ms <= maxGap && c?.type === 'keyUp' && c.key === a.key) {
        out.push({ id: a.id, type: 'keyTap', key: a.key }); i += 2; continue;
      }
      out.push(a);
    }
    return mergeDelaysIn(out);
  });
}

function mergeDelaysIn(list: Action[]): Action[] {
  const merged: Action[] = [];
  for (const a of list) {
    const prev = merged[merged.length - 1];
    if (prev && prev.type === 'delay' && a.type === 'delay' && !prev.randomMs && !a.randomMs && !prev.disabled && !a.disabled) {
      merged[merged.length - 1] = { ...prev, ms: prev.ms + a.ms };
    } else merged.push(a);
  }
  return merged;
}

/** Merge consecutive plain delays (e.g. after removing mouse moves). */
export function mergeAdjacentDelays(root: Action[]): Action[] {
  return mapContainers(root, mergeDelaysIn);
}

export type { ContainerRef, Slot };
