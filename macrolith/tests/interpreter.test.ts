import { describe, expect, it } from 'vitest';
import { AtomicClock, CTRL_PAUSE, CTRL_RUN, CTRL_STOP, VirtualClock } from '../src/main/engine/clock';
import { Interpreter, type InterpreterDeps } from '../src/main/engine/interpreter';
import { A, MockBackend, macro, opts, setPixel } from './helpers';
import type { Action, Macro } from '../src/shared/types';

function setup(extra: Partial<InterpreterDeps> = {}, library: Macro[] = []) {
  const clock = new VirtualClock();
  const backend = new MockBackend(clock);
  const lib = new Map(library.map((m) => [m.id, m]));
  const interp = new Interpreter({
    backend, clock, templates: new Map(), resolveMacro: (id) => lib.get(id), isPhysicallyHeld: () => false, ...extra,
  });
  return { clock, backend, interp };
}

describe('Interpreter – sequencing and timing', () => {
  it('replays events in order with exact delays', () => {
    const { backend, interp } = setup();
    const r = interp.run(macro([A.down('A'), A.delay(100), A.up('A'), A.delay(50), A.down('B'), A.up('B')]), opts());
    expect(r.reason).toBe('completed');
    expect(backend.events).toEqual([
      { t: 0, ev: 'down A' }, { t: 100, ev: 'up A' }, { t: 150, ev: 'down B' }, { t: 150, ev: 'up B' },
    ]);
  });

  it('applies playback speed', () => {
    const { backend, interp } = setup();
    interp.run(macro([A.down('A'), A.delay(100), A.up('A')]), opts({ speed: 2 }));
    expect(backend.events[1].t).toBe(50);
  });

  it('repeats N times with delay between repeats', () => {
    const { backend, interp } = setup();
    interp.run(macro([A.down('A'), A.delay(10), A.up('A')]), opts({ repeatCount: 3, delayBetweenRepeatsMs: 100 }));
    expect(backend.names().filter((e) => e === 'down A')).toHaveLength(3);
    expect(backend.events.map((e) => e.t)).toEqual([0, 10, 110, 120, 220, 230]);
  });

  it('nested repeat blocks multiply', () => {
    const { backend, interp } = setup();
    interp.run(macro([A.repeat(3, [A.repeat(2, [A.down('X'), A.up('X')])])]), opts());
    expect(backend.names().filter((e) => e === 'down X')).toHaveLength(6);
  });

  it('randomised delay stays within bounds', () => {
    const vals = [0, 1, 0.5, 0.25];
    let i = 0;
    const { backend, interp } = setup({ random: () => vals[i++ % vals.length] });
    interp.run(macro([A.delay(100, 20), A.down('A'), A.delay(100, 20), A.down('B')]), opts());
    // first: rand 0 → 100-20 = 80, second: rand 1 → 100+20 → 80+120 = 200
    expect(backend.events.filter((e) => e.ev.startsWith('down')).map((e) => e.t)).toEqual([80, 200]);
  });

  it('keyTap holds the key briefly regardless of speed', () => {
    const { backend, interp } = setup();
    interp.run(macro([A.tap('Space')]), opts({ speed: 10 }));
    expect(backend.events).toEqual([{ t: 0, ev: 'down Space' }, { t: 15, ev: 'up Space' }]);
  });

  it('skips disabled actions', () => {
    const { backend, interp } = setup();
    interp.run(macro([{ ...A.down('A'), disabled: true }, A.down('B')]), opts());
    expect(backend.names()).toEqual(['down B', 'up B']); // B released at end (safety)
  });
});

describe('Interpreter – safety', () => {
  it('releases held keys and buttons when stopped', () => {
    const { clock, backend, interp } = setup();
    clock.stopAt = 500;
    const r = interp.run(macro([
      A.down('LShift'), { id: 'm', type: 'mouseDown', button: 'left' }, A.delay(10_000), A.up('LShift'),
    ]), opts());
    expect(r.reason).toBe('stopped');
    expect(backend.names()).toEqual(['down LShift', 'mdown left', 'up LShift', 'mup left']);
    expect(interp.held()).toEqual([]);
  });

  it('releases held keys after an injection error', () => {
    const { backend, interp } = setup();
    backend.failOn = 'down B';
    const r = interp.run(macro([A.down('A'), A.down('B')]), opts());
    expect(r.reason).toBe('error');
    expect(r.error).toMatch(/injection failed/);
    expect(backend.names()).toEqual(['down A', 'up A']);
  });

  it('infinite repeat with zero delays is throttled by the loop guard and stoppable', () => {
    const { clock, backend, interp } = setup();
    clock.stopAt = 100;
    const r = interp.run(macro([A.down('A'), A.up('A')]), opts({ repeatCount: 0, minLoopIterationMs: 1 }));
    expect(r.reason).toBe('stopped');
    const downs = backend.names().filter((e) => e === 'down A').length;
    expect(downs).toBeGreaterThanOrEqual(99);
    expect(downs).toBeLessThanOrEqual(101);
  });

  it('while loop respects maxIterations', () => {
    const { backend, interp } = setup();
    const w: Action = { id: 'w', type: 'while', condition: { kind: 'chance', percent: 100 }, maxIterations: 7, children: [A.down('Q'), A.up('Q')] };
    interp.run(macro([w]), opts());
    expect(backend.names().filter((e) => e === 'down Q')).toHaveLength(7);
  });

  it('detects recursive runMacro', () => {
    const self = macro([], { id: 'self' });
    self.actions = [{ id: 'r', type: 'runMacro', macroId: 'self' }];
    const { interp } = setup({}, [self]);
    const r = interp.run(self, opts());
    expect(r.reason).toBe('error');
    expect(r.error).toMatch(/recursive/);
  });

  it('runs sub-macros', () => {
    const sub = macro([A.down('S'), A.up('S')], { id: 'sub' });
    const { backend, interp } = setup({}, [sub]);
    interp.run(macro([{ id: 'r', type: 'runMacro', macroId: 'sub' }, A.down('T'), A.up('T')]), opts());
    expect(backend.names()).toEqual(['down S', 'up S', 'down T', 'up T']);
  });

  it('stop action ends the macro as completed', () => {
    const { backend, interp } = setup();
    const r = interp.run(macro([A.down('A'), A.up('A'), { id: 's', type: 'stop' }, A.down('B')]), opts({ repeatCount: 5 }));
    expect(r.reason).toBe('completed');
    expect(backend.names()).toEqual(['down A', 'up A']);
  });

  it('timeout via max runtime is reported (AtomicClock)', () => {
    const ctrl = new Int32Array(new SharedArrayBuffer(8));
    const clock = new AtomicClock(ctrl, 50);
    const backend = new MockBackend(clock);
    const interp = new Interpreter({ backend, clock, templates: new Map(), resolveMacro: () => undefined, isPhysicallyHeld: () => false });
    const r = interp.run(macro([A.down('A'), A.delay(10_000)]), opts());
    expect(r.reason).toBe('timeout');
    expect(r.durationMs).toBeLessThan(200);
    expect(backend.names()).toEqual(['down A', 'up A']);
  });
});

describe('Interpreter – conditions', () => {
  it('pixelColor if/else', () => {
    const { backend, interp } = setup();
    setPixel(backend.screen, 5, 5, [250, 10, 10]);
    const ifA: Action = {
      id: 'i', type: 'if', condition: { kind: 'pixelColor', x: 5, y: 5, color: '#ff0000', tolerance: 10 },
      then: [A.down('Y'), A.up('Y')], else: [A.down('N'), A.up('N')],
    };
    interp.run(macro([ifA]), opts());
    expect(backend.names()).toEqual(['down Y', 'up Y']);
  });

  it('negated condition', () => {
    const { backend, interp } = setup();
    const ifA: Action = {
      id: 'i', type: 'if', condition: { kind: 'windowActive', titleContains: 'notepad', processName: '', negate: true },
      then: [A.down('Y'), A.up('Y')], else: [A.down('N'), A.up('N')],
    };
    interp.run(macro([ifA]), opts());
    expect(backend.names()).toEqual(['down N', 'up N']);
  });

  it('windowActive matches process with or without .exe', () => {
    const { interp } = setup();
    expect(interp.evaluate({ kind: 'windowActive', titleContains: '', processName: 'NOTEPAD' })).toBe(true);
    expect(interp.evaluate({ kind: 'windowActive', titleContains: '', processName: 'game.exe' })).toBe(false);
  });

  it('waitFor polls until the condition becomes true', () => {
    let held = false;
    const { clock, backend, interp } = setup({ isPhysicallyHeld: () => held });
    const origSleep = clock.sleepUntil.bind(clock);
    clock.sleepUntil = (t) => { origSleep(t); if (clock.t >= 300) held = true; };
    interp.run(macro([{ id: 'w', type: 'waitFor', condition: { kind: 'keyHeld', key: 'LShift' }, timeoutMs: 5000, pollMs: 50, onTimeout: 'continue' }, A.down('Z')]), opts());
    expect(backend.events[0]).toEqual({ t: 300, ev: 'down Z' });
  });

  it('waitFor timeout with onTimeout=stop ends the macro', () => {
    const { backend, interp, clock } = setup();
    const r = interp.run(macro([{ id: 'w', type: 'waitFor', condition: { kind: 'chance', percent: 0 }, timeoutMs: 1000, pollMs: 100, onTimeout: 'stop' }, A.down('Z')]), opts());
    expect(r.reason).toBe('completed');
    expect(backend.events).toHaveLength(0);
    expect(clock.t).toBe(1000);
  });

  it('imageFound locates a template and moves to its centre', () => {
    const tplData = new Uint8Array(3 * 3 * 4);
    const clock = new VirtualClock();
    const backend = new MockBackend(clock);
    const tpl = { width: 3, height: 3, data: tplData };
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) {
      const c: [number, number, number] = [(x * 80) % 256, (y * 90) % 256, 200];
      setPixel(tpl, x, y, c);
      setPixel(backend.screen, 40 + x, 60 + y, c);
    }
    const url = 'data:image/png;base64,xx';
    const interp = new Interpreter({ backend, clock, templates: new Map([[url, tpl]]), resolveMacro: () => undefined, isPhysicallyHeld: () => false });
    expect(interp.evaluate({ kind: 'imageFound', image: url, region: null, tolerance: 5, moveToMatch: true })).toBe(true);
    expect(backend.pos).toEqual({ x: 41, y: 61 });
  });
});

describe('Interpreter – mouse', () => {
  it('click at a position moves first', () => {
    const { backend, interp } = setup();
    interp.run(macro([{ id: 'c', type: 'mouseClick', button: 'right', x: 10, y: 20 }]), opts());
    expect(backend.names()).toEqual(['move 10,20', 'mdown right', 'mup right']);
  });

  it('smooth absolute move ends exactly at target over the duration', () => {
    const { backend, interp, clock } = setup();
    interp.run(macro([{ id: 'm', type: 'mouseMove', mode: 'absolute', x: 100, y: 50, durationMs: 80 }]), opts());
    expect(backend.pos).toEqual({ x: 100, y: 50 });
    expect(clock.t).toBeCloseTo(72, 0); // 10 steps, last one without trailing delay
  });

  it('smooth relative move sums to the exact delta', () => {
    const { backend, interp } = setup();
    interp.run(macro([{ id: 'm', type: 'mouseMove', mode: 'relative', x: 33, y: -17, durationMs: 100 }]), opts());
    expect(backend.pos).toEqual({ x: 33, y: -17 });
  });
});

describe('AtomicClock – real timing', () => {
  it('sleeps accurately (absolute schedule, no drift)', () => {
    const ctrl = new Int32Array(new SharedArrayBuffer(8));
    const clock = new AtomicClock(ctrl, 0);
    const backend = new MockBackend(clock);
    const interp = new Interpreter({ backend, clock, templates: new Map(), resolveMacro: () => undefined, isPhysicallyHeld: () => false });
    const actions: Action[] = [];
    for (let i = 0; i < 40; i++) actions.push(A.down('A'), A.delay(5), A.up('A'), A.delay(5));
    interp.run(macro(actions), opts());
    const t0 = backend.events[0].t; // schedule starts at the first event (after clock calibration)
    const ups = backend.events.filter((e) => e.ev === 'up A').map((e) => e.t - t0);
    // up #k is scheduled at 5 + 10k ms
    const errs = ups.slice(0, 40).map((t, k) => Math.abs(t - (5 + 10 * k)));
    const maxErr = Math.max(...errs);
    const median = [...errs].sort((x, y) => x - y)[Math.floor(errs.length / 2)];
    const total = backend.events[backend.events.length - 1].t - t0;
    console.log(`timing: median error ${median.toFixed(3)} ms, max ${maxErr.toFixed(3)} ms, total ${total.toFixed(2)} ms (ideal 395)`);
    expect(median).toBeLessThan(0.5);
    expect(maxErr).toBeLessThan(5); // worst case under a loaded CI machine
    expect(Math.abs(total - 395)).toBeLessThan(3);
  });

  it('stop wakes a long sleep immediately; pause excludes paused time', async () => {
    const ctrl = new Int32Array(new SharedArrayBuffer(8));
    const clock = new AtomicClock(ctrl, 0);
    // Pause/stop are driven from another thread in production; emulate via a worker-free trick:
    // run the sleep inside a worker so the main thread can signal.
    const { Worker } = await import('node:worker_threads');
    const code = `
      const { workerData, parentPort } = require('node:worker_threads');
      const ctrl = new Int32Array(workerData);
      const t0 = performance.now();
      Atomics.wait(ctrl, 0, 0, 10000);
      parentPort.postMessage(performance.now() - t0);
    `;
    const w = new Worker(code, { eval: true, workerData: ctrl.buffer });
    await new Promise((r) => setTimeout(r, 100));
    Atomics.store(ctrl, 0, CTRL_STOP);
    Atomics.notify(ctrl, 0);
    const waited = await new Promise<number>((r) => w.once('message', r));
    expect(waited).toBeLessThan(400);
    await w.terminate();

    // pause accounting on the in-thread clock
    Atomics.store(ctrl, 0, CTRL_PAUSE);
    setTimeout(() => { Atomics.store(ctrl, 0, CTRL_RUN); Atomics.notify(ctrl, 0); }, 0);
    // main thread is blocked inside checkpoint() while paused; timer above cannot fire, so
    // instead flip the state from a worker:
    const flip = new Worker(`
      const { workerData } = require('node:worker_threads');
      const c = new Int32Array(workerData);
      setTimeout(() => { Atomics.store(c, 0, 0); Atomics.notify(c, 0); }, 120);
    `, { eval: true, workerData: ctrl.buffer });
    const before = clock.now();
    const realBefore = performance.now();
    clock.checkpoint();
    const virt = clock.now() - before;
    const real = performance.now() - realBefore;
    expect(real).toBeGreaterThan(100);
    expect(virt).toBeLessThan(5);
    await flip.terminate();
  });
});
