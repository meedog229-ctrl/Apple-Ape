/**
 * Playback worker thread. One worker per running macro.
 * Input injection and precise sleeping happen here so the main thread (global hook,
 * hotkeys, IPC) stays responsive and an emergency stop is always processed instantly.
 */
import { parentPort, workerData } from 'node:worker_threads';
import type { Macro } from '../../shared/types';
import type { Bitmap, InputBackend } from './backends/types';
import { createNativeBackend, DryRunBackend } from './backends';
import { AtomicClock, CTRL_HELD_OFFSET } from './clock';
import { Interpreter, type RunOptions } from './interpreter';
import { SharedInputState } from './shared';

export interface WorkerInput {
  macro: Macro;
  library: Macro[];
  opts: RunOptions;
  ctrl: SharedArrayBuffer;
  shared: ReturnType<SharedInputState['transfer']>;
  templates: [string, Bitmap][];
  dryRun: boolean;
  useScanCodes: boolean;
  highPrecision: boolean;
  maxRuntimeMs: number;
}

export type WorkerMessage =
  | { type: 'iteration'; n: number }
  | { type: 'action'; id: string }
  | { type: 'paused'; paused: boolean }
  | { type: 'log'; msg: string }
  | { type: 'done'; result: ReturnType<Interpreter['run']>; dryLog?: string[] };

const input = workerData as WorkerInput;
const post = (m: WorkerMessage) => parentPort!.postMessage(m);

function main() {
  const shared = SharedInputState.from(input.shared);
  const ctrl = new Int32Array(input.ctrl);
  let backend: InputBackend;
  let real: InputBackend | null = null;
  try {
    real = createNativeBackend({ useScanCodes: input.useScanCodes });
  } catch (e) {
    if (!input.dryRun) {
      post({ type: 'done', result: { reason: 'error', error: e instanceof Error ? e.message : String(e), actionsExecuted: 0, durationMs: 0 } });
      return;
    }
  }
  backend = input.dryRun ? new DryRunBackend(real) : real!;

  const library = new Map(input.library.map((m) => [m.id, m]));
  let lastActionPost = 0;
  let pendingAction: string | null = null;

  const clock = new AtomicClock(ctrl, input.maxRuntimeMs, (paused) => post({ type: 'paused', paused }));
  const interp = new Interpreter({
    backend,
    clock,
    resolveMacro: (id) => library.get(id),
    templates: new Map(input.templates),
    isPhysicallyHeld: (k) => shared.isHeld(k),
    onInject: input.dryRun ? undefined : (slot) => shared.markInjected(slot),
    onHeld: input.dryRun ? undefined : (slot, down) => Atomics.store(ctrl, CTRL_HELD_OFFSET + slot, down ? 1 : 0),
    onIteration: (n) => post({ type: 'iteration', n }),
    onAction: (id) => {
      const now = performance.now();
      pendingAction = id;
      if (now - lastActionPost > 50) { lastActionPost = now; post({ type: 'action', id }); pendingAction = null; }
    },
    log: (msg) => post({ type: 'log', msg }),
  });

  if (input.highPrecision) backend.beginHighPrecision?.();
  let result: ReturnType<Interpreter['run']>;
  try {
    result = interp.run(input.macro, input.opts);
  } finally {
    backend.endHighPrecision?.();
  }
  if (pendingAction) post({ type: 'action', id: pendingAction });
  post({ type: 'done', result, dryLog: backend instanceof DryRunBackend ? backend.log.slice(0, 2000) : undefined });
  backend.dispose?.();
}

main();
