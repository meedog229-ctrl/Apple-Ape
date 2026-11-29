/**
 * End-to-end test of the real Electron app (Linux + Xvfb + XTest backend).
 *
 *   Linux:   xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e.cjs
 *   Windows: node scripts/e2e.cjs          (run `npm run build` first)
 *
 * Exercises the full pipeline with real OS-level input: the global hook, recorder, SQLite store,
 * playback worker, hotkeys, emergency stop, held-key safety and screen conditions. "User" input
 * is synthesised from this separate test process (xdotool on Linux, SendInput on Windows) and the
 * result is verified by what arrives in a textarea inside the app.
 */
const { _electron } = require('playwright-core');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------- "user" input driver ------------------------- */
const XDO_KEYS = { F6: 'F6', F7: 'F7', Pause: 'Pause' };
const driver = process.platform === 'win32' ? (() => {
  const { Win32Backend } = require(path.join(ROOT, 'dist/main/engine/backends/win32.js'));
  const { KEY_BY_ID } = require(path.join(ROOT, 'dist/shared/keys.js'));
  const b = new Win32Backend({ useScanCodes: true });
  const k = (id) => KEY_BY_ID.get(id);
  const block = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  return {
    type: (str, delay) => { for (const ch of str) { const key = k(ch.toUpperCase()); b.keyDown(key); block(delay / 2); b.keyUp(key); block(delay / 2); } },
    key: (id) => { b.keyDown(k(id)); block(20); b.keyUp(k(id)); },
    keydown: (id) => b.keyDown(k(id)),
    keyup: (id) => b.keyUp(k(id)),
    move: (x, y) => b.moveAbs(x, y),
  };
})() : {
  type: (str, delay) => execFileSync('xdotool', ['type', '--delay', String(delay), str]),
  key: (id) => execFileSync('xdotool', ['key', XDO_KEYS[id] ?? id.toLowerCase()]),
  keydown: (id) => execFileSync('xdotool', ['keydown', XDO_KEYS[id] ?? id.toLowerCase()]),
  keyup: (id) => execFileSync('xdotool', ['keyup', XDO_KEYS[id] ?? id.toLowerCase()]),
  move: (x, y) => execFileSync('xdotool', ['mousemove', String(x), String(y)]),
};
const results = [];
let failed = 0;

function check(name, cond, detail = '') {
  results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  if (!cond) failed++;
  console.log(results[results.length - 1]);
}

(async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'macrolith-e2e-'));
  const app = await _electron.launch({
    executablePath: require(path.join(ROOT, 'node_modules', 'electron')),
    args: process.platform === 'linux' ? ['--no-sandbox', ROOT] : [ROOT],
    cwd: ROOT,
    env: { ...process.env, MACROLITH_USER_DATA: userData },
  });
  const errors = [];
  app.process().stderr.on('data', (d) => { const s = String(d); if (/error/i.test(s) && !/dbus|gpu|GPU|viz|Debugger|Gtk/.test(s)) errors.push(s); });
  const win = await app.firstWindow();
  await win.waitForFunction(() => !!window.macrolith);
  await sleep(1500);

  const api = (fn, ...args) => win.evaluate(([f, a]) => window.macrolith[f](...a), [fn, args]);
  const state = () => api('getState');

  // Test fixture: a textarea + a magenta checkerboard block, placed at fixed page coordinates.
  await win.evaluate(() => {
    const ta = document.createElement('textarea');
    ta.id = 'e2e';
    Object.assign(ta.style, { position: 'fixed', left: '20px', top: '60px', width: '300px', height: '80px', zIndex: 9999, background: '#fff', color: '#000' });
    ta.addEventListener('keydown', (e) => { (window.__keys ||= []).push({ key: e.key, t: performance.now() }); });
    document.body.appendChild(ta);
    const blk = document.createElement('div');
    blk.id = 'blk';
    Object.assign(blk.style, { position: 'fixed', left: '400px', top: '300px', width: '40px', height: '40px', zIndex: 9999,
      background: 'repeating-conic-gradient(#ff00aa 0% 25%, #00ffcc 0% 50%) 0 0 / 10px 10px' });
    document.body.appendChild(blk);
  });
  const focusTa = async () => {
    await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.show(); w.focus(); });
    await win.evaluate(() => { const t = document.getElementById('e2e'); t.value = ''; window.__keys = []; t.focus(); });
    await sleep(150);
  };
  const text = () => win.evaluate(() => document.getElementById('e2e').value);
  const waitIdle = async (ms = 10000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { if ((await state()).runs.length === 0) return true; await sleep(50); }
    return false;
  };
  const bounds = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getContentBounds());

  const s0 = await state();
  check('app started with hook + backend', s0.info.hookAvailable && s0.info.backendAvailable, JSON.stringify(s0.info));
  check('default profiles seeded', s0.profiles.length === 3);
  await api('saveSettings', { ...s0.settings, recording: { ...s0.settings.recording, countdownSec: 0, recordMouseMove: false } });

  /* ---------------- 1. record ---------------- */
  await focusTa();
  await api('startRecording');
  await sleep(200);
  driver.type('hey', 180);
  await sleep(300);
  const recorded = await api('stopRecording');
  const typedAt = await win.evaluate(() => window.__keys.map((k) => k.t));
  const keyEvents = recorded.filter((a) => a.type === 'keyDown' || a.type === 'keyUp');
  const downs = recorded.filter((a) => a.type === 'keyDown').map((a) => a.key).join('');
  check('recorder captured key downs H,E,Y in order', downs === 'HEY', `got ${downs}`);
  check('recorder captured matching key ups', keyEvents.filter((a) => a.type === 'keyUp').length === 3);
  // Ground truth: when the keydowns actually reached the page vs. the delays the recorder stored.
  const sumBetween = (k1, k2) => {
    let t = 0, on = false;
    for (const a of recorded) {
      if (a.type === 'keyDown' && a.key === k1) on = true;
      else if (a.type === 'keyDown' && a.key === k2) break;
      else if (on && a.type === 'delay') t += a.ms;
    }
    return t;
  };
  const realHE = typedAt[1] - typedAt[0], realEY = typedAt[2] - typedAt[1];
  const recHE = sumBetween('H', 'E'), recEY = sumBetween('E', 'Y');
  check('recorded delays match real key timing (±5 ms)', Math.abs(realHE - recHE) <= 5 && Math.abs(realEY - recEY) <= 5,
    `H→E real ${realHE.toFixed(1)} / recorded ${recHE}; E→Y real ${realEY.toFixed(1)} / recorded ${recEY}`);
  check('typing reached the textarea while recording', (await text()) === 'hey');

  /* ---------------- 2. save + play ---------------- */
  const seed = (await state()).macros[0];
  const base = { ...seed, hotkey: null, hotkeyEnabled: true, activation: 'press', playback: { ...seed.playback, repeatCount: 1, speed: 1 } };
  const m = await api('saveMacro', { ...base, id: 'e2e_rec', name: 'E2E recorded', actions: recorded, hotkey: null });
  await api('discardRecording');
  await focusTa();
  await api('play', m.id);
  check('playback finished', await waitIdle());
  check('playback reproduced the typed text', (await text()) === 'hey', `got "${await text()}"`);
  const keys = await win.evaluate(() => window.__keys);
  if (keys.length >= 3) {
    const gap1 = keys[1].t - keys[0].t, gap2 = keys[2].t - keys[1].t;
    const rec1 = recorded.findIndex((a) => a.type === 'keyDown' && a.key === 'E');
    // expected gap between H-down and E-down = sum of delays between them
    let exp1 = 0; for (let i = recorded.findIndex((a) => a.type === 'keyDown' && a.key === 'H'); i < rec1; i++) if (recorded[i].type === 'delay') exp1 += recorded[i].ms;
    check('playback timing matches recording (±15 ms)', Math.abs(gap1 - exp1) < 15, `played gap ${gap1.toFixed(1)} ms vs recorded ${exp1} ms; next gap ${gap2.toFixed(1)}`);
  }
  const stats = (await state()).macros.find((x) => x.id === m.id);
  check('run statistics stored', stats.runCount === 1 && stats.lastRunAt > 0);

  /* ---------------- 3. speed ---------------- */
  await api('saveMacro', { ...stats, playback: { ...stats.playback, speed: 2 } });
  await focusTa();
  const t0 = Date.now();
  await api('play', m.id);
  await waitIdle();
  const fast = await win.evaluate(() => window.__keys);
  const span = fast.length >= 3 ? fast[2].t - fast[0].t : -1;
  check('2× speed halves the timing', span > 0 && Math.abs(span - (keys[2].t - keys[0].t) / 2) < 20, `span ${span.toFixed(1)} ms (${Date.now() - t0} ms wall)`);

  /* ---------------- 4. hotkey ---------------- */
  const hk = { key: 'F6', ctrl: false, alt: false, shift: false, win: false };
  await api('saveMacro', { ...base, id: 'e2e_hk', name: 'Hotkey macro', hotkey: hk, hotkeyEnabled: true, activation: 'press',
    actions: [{ id: 'a1', type: 'keyTap', key: 'K' }, { id: 'a2', type: 'keyTap', key: 'O' }] });
  await focusTa();
  driver.key('F6');
  await sleep(400);
  await waitIdle();
  check('F6 hotkey triggered the macro', (await text()) === 'ko', `got "${await text()}"`);

  /* -------- 5. macro pressing its own hotkey doesn't re-trigger itself -------- */
  await api('saveMacro', { ...base, id: 'e2e_hk', name: 'Hotkey macro', hotkey: hk, hotkeyEnabled: true, activation: 'toggle',
    actions: [{ id: 'a1', type: 'keyTap', key: 'F6' }, { id: 'a0', type: 'delay', ms: 100 }, { id: 'a2', type: 'keyTap', key: 'Z' }] });
  await focusTa();
  driver.key('F6');
  await sleep(500);
  await waitIdle();
  check('injected F6 did not toggle the macro off', (await text()) === 'z', `got "${await text()}"`);

  /* ---------------- 6. hotkeys disabled ---------------- */
  let st = (await state()).settings;
  await api('saveSettings', { ...st, hotkeysEnabled: false });
  await focusTa();
  driver.key('F6');
  await sleep(400);
  check('disabled hotkeys do nothing', (await text()) === '' && (await state()).runs.length === 0);
  await api('saveSettings', { ...st, hotkeysEnabled: true });

  /* ---------------- 7. emergency stop on infinite loop ---------------- */
  await api('saveMacro', { ...base, id: 'e2e_inf', name: 'Infinite', hotkey: null, playback: { ...base.playback, repeatCount: 0 },
    actions: [{ id: 'b1', type: 'keyTap', key: 'X' }, { id: 'b2', type: 'delay', ms: 40 }] });
  await focusTa();
  await api('play', 'e2e_inf');
  await sleep(600);
  const before = (await text()).length;
  driver.key('Pause');
  const stopped = await waitIdle(2000);
  const afterStop = (await text()).length;
  await sleep(300);
  check('infinite macro was running', before >= 5, `${before} chars`);
  check('emergency stop (Pause) halted it', stopped && (await text()).length === afterStop, `${afterStop} → ${(await text()).length}`);

  /* ---------------- 8. hold activation ---------------- */
  await api('saveMacro', { ...base, id: 'e2e_hold', name: 'Hold', hotkey: { ...hk, key: 'F7' }, hotkeyEnabled: true, activation: 'hold',
    actions: [{ id: 'c1', type: 'keyTap', key: 'H' }, { id: 'c2', type: 'delay', ms: 50 }] });
  await focusTa();
  driver.keydown('F7');
  await sleep(500);
  const running = (await state()).runs.length;
  driver.keyup('F7');
  const holdStopped = await waitIdle(1500);
  const n = (await text()).length;
  await sleep(300);
  check('hold mode loops while held', running === 1 && n >= 4, `${n} chars`);
  check('hold mode stops on release', holdStopped && (await text()).length === n);

  /* ---------------- 9. held keys released on stop ---------------- */
  await api('saveMacro', { ...base, id: 'e2e_shift', name: 'Shift', hotkey: null,
    actions: [{ id: 'd1', type: 'keyDown', key: 'LShift' }, { id: 'd2', type: 'delay', ms: 10000 }, { id: 'd3', type: 'keyUp', key: 'LShift' }] });
  await focusTa();
  const rid = await api('play', 'e2e_shift');
  await sleep(300);
  await api('stopRun', rid);
  await waitIdle();
  driver.type('q', 40);
  await sleep(200);
  check('Shift released after stopping mid-macro', (await text()) === 'q', `got "${await text()}"`);

  /* ---------------- 10. pause / resume ---------------- */
  await api('saveMacro', { ...base, id: 'e2e_pause', name: 'Pause', hotkey: null,
    actions: [{ id: 'e1', type: 'keyTap', key: 'A' }, { id: 'e2', type: 'delay', ms: 400 }, { id: 'e3', type: 'keyTap', key: 'B' }] });
  await focusTa();
  const pr = await api('play', 'e2e_pause');
  await sleep(150);
  await api('pauseRun', pr);
  await sleep(700);
  const midPause = await text();
  await api('resumeRun', pr);
  await waitIdle();
  check('pause holds playback; resume continues', midPause === 'a' && (await text()) === 'ab', `paused="${midPause}" final="${await text()}"`);

  /* ---------------- 11. pixel + image conditions ---------------- */
  const px = { x: bounds.x + 400 + 7, y: bounds.y + 300 + 2 }; // top-right quadrant of a 10px conic tile = magenta
  driver.move(px.x, px.y);
  await sleep(150);
  const picked = await api('pickPoint', 0);
  check('pixel picker reads cursor position and color', picked.x === px.x && picked.y === px.y && picked.color === '#ff00aa', JSON.stringify(picked));
  const tpl = await api('captureRegion', { x: bounds.x + 400, y: bounds.y + 300, w: 20, h: 20 });
  check('region capture returns a PNG', typeof tpl === 'string' && tpl.startsWith('data:image/png'));
  await api('saveMacro', { ...base, id: 'e2e_cond', name: 'Conditions', hotkey: null, actions: [
    { id: 'f1', type: 'if', condition: { kind: 'pixelColor', x: px.x, y: px.y, color: '#ff00aa', tolerance: 8 }, then: [{ id: 'f2', type: 'keyTap', key: 'P' }], else: [{ id: 'f3', type: 'keyTap', key: 'N' }] },
    { id: 'f4', type: 'if', condition: { kind: 'pixelColor', x: px.x, y: px.y, color: '#00ff00', tolerance: 8 }, then: [{ id: 'f5', type: 'keyTap', key: 'P' }], else: [{ id: 'f6', type: 'keyTap', key: 'N' }] },
    { id: 'f7', type: 'waitFor', condition: { kind: 'imageFound', image: tpl, region: null, tolerance: 16, moveToMatch: true }, timeoutMs: 3000, pollMs: 50, onTimeout: 'stop' },
    { id: 'f8', type: 'keyTap', key: 'I' },
  ] });
  driver.move(5, 5);
  await focusTa();
  const tImg = Date.now();
  await api('play', 'e2e_cond');
  await waitIdle(6000);
  check('pixel condition true/false branches', (await text()).startsWith('pn'), `got "${await text()}"`);
  check('image found on full screen', (await text()) === 'pni', `got "${await text()}" in ${Date.now() - tImg} ms`);
  const cur = await api('pickPoint', 0);
  check('moveToMatch placed the cursor on the match', Math.abs(cur.x - (bounds.x + 410)) <= 1 && Math.abs(cur.y - (bounds.y + 310)) <= 1, `${cur.x},${cur.y}`);

  /* ---------------- 12. simulation sends nothing ---------------- */
  await focusTa();
  await win.evaluate(() => { window.__fin = null; window.macrolith.on('finished', (f) => { window.__fin = f; }); });
  await api('play', m.id, { dryRun: true });
  await waitIdle();
  await sleep(100);
  const fin = await win.evaluate(() => window.__fin);
  check('simulation injects no input', (await text()) === '');
  check('simulation reports a step log', fin && fin.dryLog && fin.dryLog.some((l) => l === 'keyDown H'), fin ? fin.dryLog?.slice(0, 4).join(' | ') : 'no event');

  /* ---------------- 13. persistence across restart ---------------- */
  await app.close();
  const app2 = await _electron.launch({ executablePath: require(path.join(ROOT, 'node_modules', 'electron')), args: process.platform === 'linux' ? ['--no-sandbox', ROOT] : [ROOT], cwd: ROOT, env: { ...process.env, MACROLITH_USER_DATA: userData } });
  const w2 = await app2.firstWindow();
  await w2.waitForFunction(() => !!window.macrolith);
  const s2 = await w2.evaluate(() => window.macrolith.getState());
  check('macros persisted to SQLite across restart', s2.macros.some((x) => x.id === 'e2e_rec' && x.actions.length === recorded.length), `${s2.macros.length} macros`);
  check('automatic backup written at startup', fs.readdirSync(path.join(userData, 'backups')).length >= 1);
  check('log file written', fs.existsSync(path.join(userData, 'logs', 'macrolith.log')));
  await app2.close();

  check('no unexpected errors on stderr', errors.length === 0, errors.join('\n').slice(0, 500));
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
