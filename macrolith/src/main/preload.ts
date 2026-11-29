import { contextBridge, ipcRenderer } from 'electron';
import type { ApiEvents, MacrolithApi } from '../shared/api';

const invoke = (ch: string, ...args: unknown[]) => ipcRenderer.invoke(ch, ...args);

const api: MacrolithApi = {
  getState: () => invoke('state:get'),
  saveMacro: (m) => invoke('macro:save', m),
  deleteMacros: (ids) => invoke('macro:delete', ids),
  duplicateMacro: (id) => invoke('macro:duplicate', id),
  exportMacros: (ids) => invoke('macro:export', ids),
  importMacros: (pid) => invoke('macro:import', pid),
  saveProfile: (p) => invoke('profile:save', p),
  deleteProfile: (id, moveTo) => invoke('profile:delete', id, moveTo),
  activateProfile: (id) => invoke('profile:activate', id),
  exportProfile: (id) => invoke('profile:export', id),
  saveSettings: (s) => invoke('settings:save', s),
  play: (id, o) => invoke('player:play', id, o),
  playDraft: (m, o) => invoke('player:playDraft', m, o),
  stopRun: (id) => invoke('player:stop', id),
  stopAll: () => invoke('player:stopAll'),
  pauseRun: (id) => invoke('player:pause', id),
  resumeRun: (id) => invoke('player:resume', id),
  startRecording: () => invoke('recorder:start'),
  pauseRecording: () => invoke('recorder:pause'),
  resumeRecording: () => invoke('recorder:resume'),
  stopRecording: () => invoke('recorder:stop'),
  discardRecording: () => invoke('recorder:discard'),
  captureHotkey: () => invoke('hotkey:capture'),
  cancelHotkeyCapture: () => invoke('hotkey:cancel'),
  pickPoint: (d) => invoke('system:pickPoint', d),
  captureRegion: (r) => invoke('system:captureRegion', r),
  captureAroundCursor: (d, w, h) => invoke('system:captureAroundCursor', d, w, h),
  loadImageFile: () => invoke('system:loadImage'),
  foregroundWindow: (d) => invoke('system:foreground', d),
  createBackup: () => invoke('backup:create'),
  restoreBackup: () => invoke('backup:restore'),
  openDataFolder: () => invoke('app:openData'),
  openLogsFolder: () => invoke('app:openLogs'),
  windowControl: (a) => invoke('win:control', a),
  on: (event, cb) => {
    const listener = (_: unknown, payload: ApiEvents[typeof event]) => cb(payload);
    ipcRenderer.on(`ev:${event}`, listener);
    return () => ipcRenderer.removeListener(`ev:${event}`, listener);
  },
};

contextBridge.exposeInMainWorld('macrolith', api);
