import fs from 'node:fs';
import path from 'node:path';
import {
  app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, screen, shell, Tray, type IpcMainInvokeEvent,
} from 'electron';
import type { ApiEvents, FullState, PickResult } from '../shared/api';
import { INPUT_SLOT_COUNT, KEYS, MOUSE_BUTTONS } from '../shared/keys';
import {
  DEFAULT_PROFILE_ID, cloneWithNewIds, formatHotkey, makeExportBundle, newMacro, parseImport, rgbToHex, sanitizeMacro,
  sanitizeProfile, sanitizeSettings, uid,
} from '../shared/model';
import type { Macro, Profile, Settings } from '../shared/types';
import { createNativeBackend } from './engine/backends';
import type { Bitmap, InputBackend } from './engine/backends/types';
import { Player } from './engine/player';
import { SharedInputState } from './engine/shared';
import { Store, writeAutoBackup } from './services/db';
import { GlobalHook } from './services/hook';
import { HotkeyService } from './services/hotkeys';
import { Logger } from './services/logger';
import { Recorder } from './services/recorder';

const isDev = !app.isPackaged && process.env.MACROLITH_DEV_URL;

export class MacrolithApp {
  private win: BrowserWindow | null = null;
  private tray: Tray | null = null;
  private store!: Store;
  private log!: Logger;
  private shared = SharedInputState.create();
  private hook!: GlobalHook;
  private player!: Player;
  private recorder!: Recorder;
  private hotkeys!: HotkeyService;
  private settings!: Settings;
  private backend: InputBackend | null = null;
  private backendError: string | null = null;
  private quitting = false;
  private watcher: NodeJS.Timeout | null = null;
  private lastForeground = '';
  private dataDir = app.getPath('userData');

  async init() {
    this.log = new Logger(path.join(this.dataDir, 'logs'));
    this.log.info(`Macrolith ${app.getVersion()} starting on ${process.platform} ${process.arch}`);
    const wasm = app.isPackaged
      ? path.join(process.resourcesPath, 'sql-wasm.wasm')
      : path.join(app.getAppPath(), 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm');
    this.store = await Store.open(path.join(this.dataDir, 'macrolith.db'), wasm);
    this.store.onError = (m) => this.log.error(m);
    this.seedExamples();
    this.settings = this.store.getSettings();
    if (!this.store.listProfiles().some((p) => p.id === this.settings.activeProfileId)) {
      this.settings = this.store.saveSettings({ ...this.settings, activeProfileId: this.store.listProfiles()[0]?.id ?? DEFAULT_PROFILE_ID });
    }

    try {
      this.backend = createNativeBackend({ useScanCodes: this.settings.playback.useScanCodes });
    } catch (e) {
      this.backendError = e instanceof Error ? e.message : String(e);
      this.log.warn(`Input backend unavailable: ${this.backendError}`);
    }

    this.player = new Player(
      this.shared,
      () => this.settings,
      () => this.store.listMacros(),
      (m) => this.store.listProfiles().find((p) => p.id === m.profileId)?.speedMultiplier ?? 1,
      (url) => this.decodeTemplate(url),
      (slots) => this.releaseSlots(slots),
    );
    this.player.on('status', (runs) => { this.send('runs', runs); this.updateTray(); });
    this.player.on('finished', (f) => {
      const msg = `${f.macroName}: ${f.reason}${f.error ? ` (${f.error})` : ''} · ${f.actionsExecuted} actions in ${(f.durationMs / 1000).toFixed(2)} s`;
      if (f.reason === 'error') this.log.error(msg); else this.log.info(msg);
      this.send('finished', f);
    });
    this.player.on('log', (m) => this.log.info(m));

    this.recorder = new Recorder((x, y) => this.isOwnWindowPoint(x, y));
    this.recorder.on('status', (s) => { this.send('recorder', s); this.updateTray(); });
    this.recorder.on('appended', (a) => this.send('recorderAppended', a));

    this.hook = new GlobalHook(this.shared, (m) => this.log.info(m));
    this.hotkeys = new HotkeyService(this.hook, {
      emergencyStop: () => {
        this.log.warn('Emergency stop');
        this.player.stopAll();
      },
      toggleHotkeys: () => this.updateSettings({ ...this.settings, hotkeysEnabled: !this.settings.hotkeysEnabled }),
      toggleRecording: (keys) => {
        if (this.recorder.state === 'idle') this.recorder.start(this.settings.recording, 0);
        else this.finishRecording({ viaHotkey: keys });
      },
      isRunning: (id) => this.player.isRunning(id),
      start: (m, mode) => this.startMacro(m, { repeatOverride: mode === 'hold' ? 0 : undefined }),
      stop: (id) => this.player.stopMacro(id),
    });
    this.hook.on('input', (ev) => {
      this.recorder.handle(ev);
      this.hotkeys.handle(ev);
    });
    this.refreshHotkeys();
    this.hook.start();

    this.applyStartup();
    this.registerIpc();
    this.createWindow();
    this.createTray();
    this.startWatcher();

    if (this.settings.autoBackup) {
      try { writeAutoBackup(this.store, path.join(this.dataDir, 'backups')); } catch (e) { this.log.warn(`Auto-backup failed: ${String(e)}`); }
    }
  }

  /* --------------------------------- helpers --------------------------------- */

  private send<K extends keyof ApiEvents>(ch: K, payload: ApiEvents[K]) {
    if (this.win && !this.win.isDestroyed()) this.win.webContents.send(`ev:${ch}`, payload);
  }

  private refreshHotkeys() {
    this.hotkeys.update(this.settings, this.store.listMacros(this.settings.activeProfileId));
  }

  private broadcastMacros() {
    this.send('macros', this.store.listMacros());
    this.refreshHotkeys();
  }

  private updateSettings(s: Settings): Settings {
    const prevLogin = this.settings.startup.launchOnLogin;
    this.settings = this.store.saveSettings(s);
    if (prevLogin !== this.settings.startup.launchOnLogin) this.applyStartup();
    this.refreshHotkeys();
    this.send('settings', this.settings);
    this.updateTray();
    return this.settings;
  }

  private startMacro(m: Macro, so: { dryRun?: boolean; repeatOverride?: number } = {}): string {
    const runId = this.player.start(m, so);
    if (!so.dryRun && this.store.getMacro(m.id)) {
      const fresh = this.store.getMacro(m.id)!;
      this.store.saveMacro({ ...fresh, lastRunAt: Date.now(), runCount: fresh.runCount + 1 });
      this.send('macros', this.store.listMacros());
    }
    return runId;
  }

  private finishRecording(opts: { viaHotkey?: string[]; viaUi?: boolean }) {
    const actions = this.recorder.stop(opts);
    this.send('recorderReset', actions);
    if (opts.viaHotkey) {
      this.showWindow();
      this.send('navigate', 'recorder');
    }
    return actions;
  }

  private isOwnWindowPoint(x: number, y: number): boolean {
    const w = this.win;
    if (!w || w.isDestroyed() || !w.isVisible() || w.isMinimized() || !w.isFocused()) return false;
    // Hook coordinates are physical pixels; window bounds are DIPs.
    const p = process.platform === 'win32' ? screen.screenToDipPoint({ x, y }) : { x, y };
    const b = w.getBounds();
    return p.x >= b.x && p.y >= b.y && p.x < b.x + b.width && p.y < b.y + b.height;
  }

  private decodeTemplate(url: string): Bitmap | null {
    try {
      const img = nativeImage.createFromDataURL(url);
      if (img.isEmpty()) return null;
      const { width, height } = img.getSize();
      const buf = img.toBitmap();
      return { width, height, data: new Uint8Array(buf.buffer, buf.byteOffset, buf.length) };
    } catch {
      return null;
    }
  }

  private encodeBitmap(b: Bitmap): string {
    return nativeImage.createFromBitmap(Buffer.from(b.data), { width: b.width, height: b.height }).toDataURL();
  }

  private releaseSlots(slots: number[]) {
    if (!this.backend) return;
    for (const s of slots) {
      if (s < KEYS.length) this.backend.keyUp(KEYS[s]);
      else if (s < INPUT_SLOT_COUNT) this.backend.mouseUp(MOUSE_BUTTONS[s - KEYS.length].id);
    }
  }

  private requireBackend(): InputBackend {
    if (!this.backend) throw new Error(this.backendError ?? 'Input backend unavailable');
    return this.backend;
  }

  private delay(sec: number) { return new Promise((r) => setTimeout(r, Math.max(0, sec) * 1000)); }

  /* -------------------------------- profiles --------------------------------- */

  private startWatcher() {
    this.watcher = setInterval(() => {
      if (!this.backend) return;
      let fg: { title: string; process: string } | null = null;
      try { fg = this.backend.foregroundWindow(); } catch { return; }
      if (!fg || !fg.process) return;
      const proc = fg.process.toLowerCase();
      if (proc === this.lastForeground) return;
      this.lastForeground = proc;
      if (proc === path.basename(process.execPath).toLowerCase()) return;
      const match = this.store.listProfiles().find((p) =>
        p.autoActivateProcesses.split(',').map((s) => s.trim().toLowerCase().replace(/\.exe$/, '')).filter(Boolean)
          .includes(proc.replace(/\.exe$/, '')));
      if (match && match.id !== this.settings.activeProfileId) {
        this.log.info(`Auto-activated profile "${match.name}" (${fg.process} focused)`);
        this.updateSettings({ ...this.settings, activeProfileId: match.id });
      }
    }, 1000);
  }

  /* ---------------------------------- window --------------------------------- */

  private iconPath() {
    const base = app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), 'build');
    return path.join(base, process.platform === 'win32' ? 'icon.ico' : 'icon.png');
  }

  private createWindow() {
    const hidden = process.argv.includes('--hidden') || this.settings.startup.startMinimized;
    this.win = new BrowserWindow({
      width: 1320, height: 840, minWidth: 1040, minHeight: 680,
      frame: false, backgroundColor: '#0b0d12', show: false, title: 'Macrolith',
      icon: fs.existsSync(this.iconPath()) ? this.iconPath() : undefined,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true,
        backgroundThrottling: false,
      },
    });
    this.win.once('ready-to-show', () => { if (!hidden) this.win?.show(); });
    this.win.on('close', (e) => {
      if (!this.quitting && this.settings.startup.minimizeToTray && this.tray) {
        e.preventDefault();
        this.win?.hide();
      }
    });
    this.win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/.test(url)) void shell.openExternal(url);
      return { action: 'deny' };
    });
    this.win.webContents.on('will-navigate', (e) => e.preventDefault());
    if (isDev) void this.win.loadURL(process.env.MACROLITH_DEV_URL!);
    else void this.win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  }

  showWindow() {
    if (!this.win) return;
    if (this.win.isMinimized()) this.win.restore();
    this.win.show();
    this.win.focus();
  }

  private createTray() {
    try {
      const icon = nativeImage.createFromPath(path.join(app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), 'build'), 'tray.png'));
      this.tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
      this.tray.setToolTip('Macrolith');
      this.tray.on('click', () => this.showWindow());
      this.updateTray();
    } catch (e) {
      this.log.warn(`Tray unavailable: ${String(e)}`);
      this.tray = null;
    }
  }

  private updateTray() {
    if (!this.tray) return;
    const runs = this.player.list();
    const rec = this.recorder.state;
    this.tray.setToolTip(`Macrolith — ${runs.length ? `${runs.length} running` : 'idle'}${rec !== 'idle' ? ' · recording' : ''}`);
    this.tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Open Macrolith', click: () => this.showWindow() },
      { type: 'separator' },
      { label: 'Hotkeys enabled', type: 'checkbox', checked: this.settings.hotkeysEnabled, click: () => this.updateSettings({ ...this.settings, hotkeysEnabled: !this.settings.hotkeysEnabled }) },
      { label: `Stop all macros (${formatHotkey(this.settings.emergencyStopHotkey)})`, enabled: runs.length > 0, click: () => this.player.stopAll() },
      {
        label: 'Active profile',
        submenu: this.store.listProfiles().map((p) => ({
          label: p.name, type: 'radio' as const, checked: p.id === this.settings.activeProfileId,
          click: () => this.updateSettings({ ...this.settings, activeProfileId: p.id }),
        })),
      },
      { type: 'separator' },
      { label: 'Quit', click: () => { this.quitting = true; app.quit(); } },
    ]));
  }

  private applyStartup() {
    if (process.platform !== 'win32' || !app.isPackaged) return;
    app.setLoginItemSettings({ openAtLogin: this.settings.startup.launchOnLogin, args: ['--hidden'] });
  }

  /* ----------------------------------- IPC ----------------------------------- */

  private registerIpc() {
    const h = (ch: string, fn: (e: IpcMainInvokeEvent, ...args: never[]) => unknown) => {
      ipcMain.handle(ch, async (e, ...args) => {
        try {
          return await fn(e, ...(args as never[]));
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          this.log.error(`${ch}: ${msg}`);
          throw new Error(msg);
        }
      });
    };

    h('state:get', (): FullState => ({
      info: {
        version: app.getVersion(), platform: process.platform, hookAvailable: this.hook.running, hookError: this.hook.error,
        backendAvailable: !!this.backend, backendError: this.backendError, dataDir: this.dataDir,
      },
      macros: this.store.listMacros(),
      profiles: this.store.listProfiles(),
      settings: this.settings,
      runs: this.player.list(),
      recorder: this.recorder.getStatus(),
      recorderActions: this.recorder.getActions(),
      logs: this.log.recent(),
    }));

    h('macro:save', (_e, m: Macro) => {
      const clean = sanitizeMacro(m, this.settings.activeProfileId);
      const prev = this.store.getMacro(clean.id);
      // usage stats are owned by the main process; never let a stale editor copy overwrite them
      const saved = this.store.saveMacro({ ...clean, updatedAt: Date.now(), runCount: prev?.runCount ?? clean.runCount, lastRunAt: prev?.lastRunAt ?? clean.lastRunAt });
      this.broadcastMacros();
      return saved;
    });
    h('macro:delete', (_e, ids: string[]) => {
      for (const id of ids) { this.player.stopMacro(id); this.store.deleteMacro(id); }
      this.broadcastMacros();
    });
    h('macro:duplicate', (_e, id: string) => {
      const m = this.store.getMacro(id);
      if (!m) throw new Error('Macro not found');
      const now = Date.now();
      const copy: Macro = {
        ...m, id: uid('m_'), name: `${m.name} (copy)`, createdAt: now, updatedAt: now, lastRunAt: null, runCount: 0,
        hotkey: null, actions: m.actions.map((a) => cloneWithNewIds(a)),
      };
      const saved = this.store.saveMacro(copy);
      this.broadcastMacros();
      return saved;
    });
    h('macro:export', async (_e, ids: string[]) => {
      const macros = ids.map((id) => this.store.getMacro(id)).filter((m): m is Macro => !!m);
      if (!macros.length) throw new Error('Nothing to export');
      const name = macros.length === 1 ? macros[0].name.replace(/[^\w\- ]+/g, '').trim() || 'macro' : `macrolith-${macros.length}-macros`;
      const r = await dialog.showSaveDialog(this.win!, { title: 'Export macros', defaultPath: `${name}.macro.json`, filters: [{ name: 'Macrolith macro', extensions: ['json'] }] });
      if (r.canceled || !r.filePath) return null;
      fs.writeFileSync(r.filePath, JSON.stringify(makeExportBundle(macros), null, 2));
      this.log.info(`Exported ${macros.length} macro(s) to ${r.filePath}`);
      return r.filePath;
    });
    h('macro:import', async (_e, targetProfileId: string) => {
      const r = await dialog.showOpenDialog(this.win!, { title: 'Import macros', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Macro files', extensions: ['json'] }] });
      if (r.canceled || !r.filePaths.length) return null;
      let imported = 0, profilesAdded = 0;
      const existingProfiles = new Set(this.store.listProfiles().map((p) => p.id));
      for (const f of r.filePaths) {
        const stat = fs.statSync(f);
        if (stat.size > 50 * 1024 * 1024) throw new Error(`${path.basename(f)} is too large`);
        const { macros, profiles } = parseImport(fs.readFileSync(f, 'utf8'), targetProfileId);
        for (const p of profiles) {
          if (!existingProfiles.has(p.id)) { this.store.saveProfile(p); existingProfiles.add(p.id); profilesAdded++; }
        }
        for (const m of macros) {
          // Always import as new macros (new ids) so imports never overwrite existing work.
          const profileId = existingProfiles.has(m.profileId) && profiles.some((p) => p.id === m.profileId) ? m.profileId : targetProfileId;
          this.store.saveMacro({ ...m, id: uid('m_'), profileId, actions: m.actions.map((a) => cloneWithNewIds(a)) });
          imported++;
        }
      }
      this.log.info(`Imported ${imported} macro(s)`);
      this.broadcastMacros();
      this.send('profiles', this.store.listProfiles());
      return { imported, profiles: profilesAdded };
    });

    h('profile:save', (_e, p: Profile) => {
      const saved = this.store.saveProfile({ ...sanitizeProfile(p), updatedAt: Date.now() });
      this.send('profiles', this.store.listProfiles());
      this.updateTray();
      return saved;
    });
    h('profile:delete', (_e, id: string, moveTo: string | null) => {
      const profiles = this.store.listProfiles();
      if (profiles.length <= 1) throw new Error('At least one profile is required');
      for (const m of this.store.listMacros(id)) this.player.stopMacro(m.id);
      this.store.deleteProfile(id, moveTo);
      if (this.settings.activeProfileId === id) {
        this.updateSettings({ ...this.settings, activeProfileId: moveTo ?? this.store.listProfiles()[0].id });
      }
      this.send('profiles', this.store.listProfiles());
      this.broadcastMacros();
      this.updateTray();
    });
    h('profile:activate', (_e, id: string) => {
      if (!this.store.listProfiles().some((p) => p.id === id)) throw new Error('Profile not found');
      this.updateSettings({ ...this.settings, activeProfileId: id });
    });
    h('profile:export', async (_e, id: string) => {
      const p = this.store.listProfiles().find((x) => x.id === id);
      if (!p) throw new Error('Profile not found');
      const r = await dialog.showSaveDialog(this.win!, { title: 'Export profile', defaultPath: `${p.name}.profile.json`, filters: [{ name: 'Macrolith profile', extensions: ['json'] }] });
      if (r.canceled || !r.filePath) return null;
      fs.writeFileSync(r.filePath, JSON.stringify(makeExportBundle(this.store.listMacros(id), [p]), null, 2));
      return r.filePath;
    });

    h('settings:save', (_e, s: Settings) => this.updateSettings(sanitizeSettings(s)));

    h('player:play', (_e, id: string, o?: { dryRun?: boolean }) => {
      const m = this.store.getMacro(id);
      if (!m) throw new Error('Macro not found');
      return this.startMacro(m, { dryRun: o?.dryRun });
    });
    h('player:playDraft', (_e, m: Macro, o?: { dryRun?: boolean }) => this.startMacro(sanitizeMacro(m, this.settings.activeProfileId), { dryRun: o?.dryRun }));
    h('player:stop', (_e, id: string) => this.player.stop(id));
    h('player:stopAll', () => this.player.stopAll());
    h('player:pause', (_e, id: string) => this.player.pause(id));
    h('player:resume', (_e, id: string) => this.player.resume(id));

    h('recorder:start', () => {
      if (!this.hook.running) throw new Error(`Recording needs the global input hook: ${this.hook.error ?? 'not running'}`);
      this.recorder.start(this.settings.recording);
    });
    h('recorder:pause', () => this.recorder.pause());
    h('recorder:resume', () => this.recorder.resume());
    h('recorder:stop', () => this.finishRecording({ viaUi: true }));
    h('recorder:discard', () => { this.recorder.discard(); this.send('recorderReset', []); });

    h('hotkey:capture', () => {
      if (!this.hook.running) throw new Error('Global input hook is not running');
      return this.hotkeys.capture();
    });
    h('hotkey:cancel', () => this.hotkeys.cancelCapture());

    h('system:pickPoint', async (_e, delaySec: number): Promise<PickResult> => {
      const b = this.requireBackend();
      await this.delay(Math.min(10, delaySec));
      const p = b.cursorPos();
      const px = b.pixel(p.x, p.y);
      return { x: p.x, y: p.y, color: px ? rgbToHex(px[0], px[1], px[2]) : null };
    });
    h('system:captureRegion', (_e, r: { x: number; y: number; w: number; h: number }) => {
      const b = this.requireBackend();
      const w = Math.min(2000, Math.max(1, Math.round(r.w))), hh = Math.min(2000, Math.max(1, Math.round(r.h)));
      const bmp = b.capture(Math.round(r.x), Math.round(r.y), w, hh);
      return bmp ? this.encodeBitmap(bmp) : null;
    });
    h('system:captureAroundCursor', async (_e, delaySec: number, w: number, hh: number) => {
      const b = this.requireBackend();
      await this.delay(Math.min(10, delaySec));
      const p = b.cursorPos();
      const cw = Math.min(800, Math.max(4, Math.round(w))), ch = Math.min(800, Math.max(4, Math.round(hh)));
      const x = p.x - Math.floor(cw / 2), y = p.y - Math.floor(ch / 2);
      const bmp = b.capture(x, y, cw, ch);
      return { image: bmp ? this.encodeBitmap(bmp) : null, x, y };
    });
    h('system:loadImage', async () => {
      const r = await dialog.showOpenDialog(this.win!, { title: 'Choose template image', properties: ['openFile'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'bmp'] }] });
      if (r.canceled || !r.filePaths[0]) return null;
      const img = nativeImage.createFromPath(r.filePaths[0]);
      if (img.isEmpty()) throw new Error('Could not read that image');
      const { width, height } = img.getSize();
      if (width * height > 1_000_000) throw new Error('Template images must be at most 1 megapixel');
      return img.toDataURL();
    });
    h('system:foreground', async (_e, delaySec: number) => {
      const b = this.requireBackend();
      await this.delay(Math.min(10, delaySec));
      return b.foregroundWindow();
    });

    h('backup:create', async () => {
      const stamp = new Date().toISOString().slice(0, 10);
      const r = await dialog.showSaveDialog(this.win!, { title: 'Create backup', defaultPath: `macrolith-backup-${stamp}.mlbak`, filters: [{ name: 'Macrolith backup', extensions: ['mlbak'] }] });
      if (r.canceled || !r.filePath) return null;
      fs.writeFileSync(r.filePath, this.store.exportBytes());
      this.log.info(`Backup written to ${r.filePath}`);
      return r.filePath;
    });
    h('backup:restore', async () => {
      const r = await dialog.showOpenDialog(this.win!, { title: 'Restore backup', properties: ['openFile'], filters: [{ name: 'Macrolith backup', extensions: ['mlbak', 'db'] }] });
      if (r.canceled || !r.filePaths[0]) return false;
      const confirm = await dialog.showMessageBox(this.win!, {
        type: 'warning', buttons: ['Restore', 'Cancel'], defaultId: 1, cancelId: 1,
        message: 'Replace all current macros, profiles and settings with this backup?',
        detail: 'A safety backup of the current data is saved first.',
      });
      if (confirm.response !== 0) return false;
      this.player.stopAll();
      writeAutoBackup(this.store, path.join(this.dataDir, 'backups'), 20);
      this.store.restoreBytes(fs.readFileSync(r.filePaths[0]));
      this.settings = this.store.getSettings();
      this.refreshHotkeys();
      this.send('settings', this.settings);
      this.send('profiles', this.store.listProfiles());
      this.send('macros', this.store.listMacros());
      this.log.info(`Restored backup ${r.filePaths[0]}`);
      return true;
    });
    h('app:openData', () => shell.openPath(this.dataDir));
    h('app:openLogs', () => shell.openPath(this.log.directory ?? this.dataDir));

    h('win:control', (_e, a: 'minimize' | 'maximize' | 'close') => {
      if (!this.win) return;
      if (a === 'minimize') this.win.minimize();
      else if (a === 'maximize') { if (this.win.isMaximized()) this.win.unmaximize(); else this.win.maximize(); }
      else this.win.close();
    });

    this.log.listeners.add((e) => this.send('log', e));
  }

  /* --------------------------------- shutdown -------------------------------- */

  async shutdown() {
    this.quitting = true;
    if (this.watcher) clearInterval(this.watcher);
    this.player.stopAll();
    await this.player.drain();
    this.hook.stop();
    this.store.close();
    this.backend?.dispose?.();
    this.log.info('Shutdown complete');
    this.log.close();
  }

  setQuitting() { this.quitting = true; }

  /** used by the first-run seed */
  seedExamples() {
    if (this.store.listMacros().length) return;
    const m = newMacro(DEFAULT_PROFILE_ID, 'Example: spam E');
    m.description = 'Presses E every 100 ms while toggled on with F6. Enable its hotkey in the editor to try it.';
    m.hotkey = { key: 'F6', ctrl: false, alt: false, shift: false, win: false };
    m.hotkeyEnabled = false;
    m.activation = 'toggle';
    m.playback.repeatCount = 0;
    m.actions = [
      { id: uid('a_'), type: 'keyTap', key: 'E' },
      { id: uid('a_'), type: 'delay', ms: 100 },
    ];
    this.store.saveMacro(m);
  }
}
