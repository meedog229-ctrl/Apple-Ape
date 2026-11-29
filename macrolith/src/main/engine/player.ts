import { EventEmitter } from 'node:events';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { uid, walk } from '../../shared/model';
import type { Macro, RunFinished, RunStatus, Settings } from '../../shared/types';
import type { Bitmap } from './backends/types';
import { INPUT_SLOT_COUNT } from '../../shared/keys';
import { CTRL_HELD_OFFSET, CTRL_PAUSE, CTRL_RUN, CTRL_STOP } from './clock';
import type { SharedInputState } from './shared';
import type { WorkerInput, WorkerMessage } from './worker';

interface Run {
  status: RunStatus;
  worker: Worker;
  ctrl: Int32Array;
  killTimer?: NodeJS.Timeout;
}

export interface StartOptions {
  dryRun?: boolean;
  /** overrides macro.playback.repeatCount (used by "hold" activation → loop until released) */
  repeatOverride?: number;
}

export interface PlayerEvents {
  status: [RunStatus[]];
  finished: [RunFinished & { macroName: string; dryLog?: string[] }];
  log: [string];
}

/**
 * Owns playback workers. Main-thread side of the engine.
 */
export class Player extends EventEmitter<PlayerEvents> {
  private runs = new Map<string, Run>();
  private emitTimer: NodeJS.Timeout | null = null;

  constructor(
    private shared: SharedInputState,
    private getSettings: () => Settings,
    private getLibrary: () => Macro[],
    private speedMultiplierFor: (macro: Macro) => number,
    private decodeTemplate: (dataUrl: string) => Bitmap | null,
    /** releases the given input slots from the main thread (used only if a worker had to be killed) */
    private releaseSlots: (slots: number[]) => void,
    private workerPath = path.join(__dirname, 'worker.js'),
  ) {
    super();
  }

  list(): RunStatus[] {
    return [...this.runs.values()].map((r) => ({ ...r.status }));
  }

  isRunning(macroId: string): boolean {
    for (const r of this.runs.values()) if (r.status.macroId === macroId) return true;
    return false;
  }

  runIdFor(macroId: string): string | undefined {
    for (const r of this.runs.values()) if (r.status.macroId === macroId) return r.status.runId;
    return undefined;
  }

  start(macro: Macro, so: StartOptions = {}): string {
    const settings = this.getSettings();
    if (this.runs.size >= settings.playback.maxConcurrentMacros) {
      throw new Error(`At most ${settings.playback.maxConcurrentMacros} macros can run at once (see Settings → Playback)`);
    }
    const library = this.getLibrary();
    const deps = this.collectDeps(macro, library);
    const templates = this.collectTemplates([macro, ...deps]);
    const pb = macro.playback;
    const speed = Math.min(10, Math.max(0.1, pb.speed * this.speedMultiplierFor(macro)));
    const ctrlBuf = new SharedArrayBuffer((CTRL_HELD_OFFSET + INPUT_SLOT_COUNT) * 4);
    const ctrl = new Int32Array(ctrlBuf);
    const runId = uid('r_');
    const repeatCount = so.repeatOverride ?? pb.repeatCount;
    const input: WorkerInput = {
      macro,
      library: deps,
      opts: {
        speed,
        repeatCount,
        delayBetweenRepeatsMs: pb.delayBetweenRepeatsMs,
        randomizePercent: pb.randomizePercent,
        minLoopIterationMs: settings.playback.minLoopIterationMs,
        releaseHeldOnStop: settings.playback.releaseHeldOnStop,
      },
      ctrl: ctrlBuf,
      shared: this.shared.transfer(),
      templates,
      dryRun: !!so.dryRun,
      useScanCodes: settings.playback.useScanCodes,
      highPrecision: settings.playback.highPrecisionTimer,
      maxRuntimeMs: pb.maxRuntimeSec * 1000,
    };
    const worker = new Worker(this.workerPath, { workerData: input });
    const run: Run = {
      worker,
      ctrl,
      status: {
        runId, macroId: macro.id, macroName: macro.name, state: 'running', iteration: 0, totalIterations: repeatCount,
        startedAt: Date.now(), currentActionId: null, dryRun: !!so.dryRun,
      },
    };
    this.runs.set(runId, run);
    let finished = false;
    const finish = (f: Omit<RunFinished, 'runId' | 'macroId'>, dryLog?: string[]) => {
      if (finished) return;
      finished = true;
      if (run.killTimer) clearTimeout(run.killTimer);
      const stuck: number[] = [];
      for (let i = 0; i < INPUT_SLOT_COUNT; i++) if (Atomics.load(run.ctrl, CTRL_HELD_OFFSET + i) === 1) stuck.push(i);
      if (stuck.length && !so.dryRun) {
        this.emit('log', `Releasing ${stuck.length} input(s) left held by ${macro.name}`);
        try { this.releaseSlots(stuck); } catch (e) { this.emit('log', `Fallback release failed: ${String(e)}`); }
      }
      this.runs.delete(runId);
      this.emit('finished', { ...f, runId, macroId: macro.id, macroName: macro.name, dryLog });
      this.scheduleEmit(true);
    };
    worker.on('message', (m: WorkerMessage) => {
      switch (m.type) {
        case 'iteration': run.status.iteration = m.n; this.scheduleEmit(); break;
        case 'action': run.status.currentActionId = m.id; this.scheduleEmit(); break;
        case 'paused': run.status.state = m.paused ? 'paused' : 'running'; this.scheduleEmit(true); break;
        case 'log': this.emit('log', `[${macro.name}] ${m.msg}`); break;
        case 'done': finish(m.result, m.dryLog); break;
      }
    });
    worker.on('error', (e) => finish({ reason: 'error', error: e.message, actionsExecuted: 0, durationMs: Date.now() - run.status.startedAt }));
    worker.on('exit', (code) => {
      if (!finished) finish({ reason: code === 0 ? 'completed' : 'error', error: code === 0 ? undefined : `worker exited with code ${code}`, actionsExecuted: 0, durationMs: Date.now() - run.status.startedAt });
    });
    this.scheduleEmit(true);
    return runId;
  }

  private setCtrl(run: Run, v: number) {
    Atomics.store(run.ctrl, 0, v);
    Atomics.notify(run.ctrl, 0);
  }

  stop(runId: string) {
    const run = this.runs.get(runId);
    if (!run) return;
    this.setCtrl(run, CTRL_STOP);
    // Safety net: if the worker is stuck inside a native call, terminate it. Anything it still
    // held is then released from the main thread (see `finish`).
    if (!run.killTimer) {
      run.killTimer = setTimeout(() => {
        if (this.runs.has(runId)) {
          this.emit('log', `Run ${run.status.macroName} did not stop within 2 s; terminating worker`);
          void run.worker.terminate();
        }
      }, 2000);
    }
  }

  stopMacro(macroId: string) {
    for (const r of this.runs.values()) if (r.status.macroId === macroId) this.stop(r.status.runId);
  }

  stopAll() {
    for (const id of [...this.runs.keys()]) this.stop(id);
  }

  pause(runId: string) {
    const run = this.runs.get(runId);
    if (run && Atomics.load(run.ctrl, 0) === CTRL_RUN) this.setCtrl(run, CTRL_PAUSE);
  }

  resume(runId: string) {
    const run = this.runs.get(runId);
    if (run && Atomics.load(run.ctrl, 0) === CTRL_PAUSE) this.setCtrl(run, CTRL_RUN);
  }

  /** Wait until every run has finished (used on shutdown). */
  async drain(timeoutMs = 3000): Promise<void> {
    const start = Date.now();
    while (this.runs.size && Date.now() - start < timeoutMs) await new Promise((r) => setTimeout(r, 20));
    for (const r of this.runs.values()) await r.worker.terminate();
  }

  private scheduleEmit(immediate = false) {
    if (immediate) {
      if (this.emitTimer) { clearTimeout(this.emitTimer); this.emitTimer = null; }
      this.emit('status', this.list());
      return;
    }
    if (this.emitTimer) return;
    this.emitTimer = setTimeout(() => { this.emitTimer = null; this.emit('status', this.list()); }, 60);
  }

  private collectDeps(macro: Macro, library: Macro[]): Macro[] {
    const byId = new Map(library.map((m) => [m.id, m]));
    const out = new Map<string, Macro>();
    const visit = (m: Macro) => {
      walk(m.actions, (a) => {
        if (a.type === 'runMacro' && a.macroId && !out.has(a.macroId) && a.macroId !== macro.id) {
          const dep = byId.get(a.macroId);
          if (dep) { out.set(dep.id, dep); visit(dep); }
        }
      });
    };
    visit(macro);
    return [...out.values()];
  }

  private collectTemplates(macros: Macro[]): [string, Bitmap][] {
    const urls = new Set<string>();
    for (const m of macros) {
      walk(m.actions, (a) => {
        if ((a.type === 'if' || a.type === 'while' || a.type === 'waitFor') && a.condition.kind === 'imageFound' && a.condition.image) {
          urls.add(a.condition.image);
        }
      });
    }
    const out: [string, Bitmap][] = [];
    for (const u of urls) {
      const bmp = this.decodeTemplate(u);
      if (bmp) out.push([u, bmp]);
    }
    return out;
  }
}
