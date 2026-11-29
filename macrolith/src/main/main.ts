import { app, dialog } from 'electron';
import { MacrolithApp } from './app';

app.setAppUserModelId('net.macrolith.app');
// Allows isolated data dirs (automated tests, portable setups).
if (process.env.MACROLITH_USER_DATA) app.setPath('userData', process.env.MACROLITH_USER_DATA);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  const instance = new MacrolithApp();
  let shuttingDown = false;

  app.on('second-instance', () => instance.showWindow());

  app.whenReady().then(() => instance.init()).catch((e) => {
    dialog.showErrorBox('Macrolith failed to start', e instanceof Error ? e.stack ?? e.message : String(e));
    app.exit(1);
  });

  app.on('before-quit', (e) => {
    instance.setQuitting();
    if (shuttingDown) return;
    e.preventDefault();
    shuttingDown = true;
    instance.shutdown().finally(() => app.exit(0));
  });

  app.on('window-all-closed', () => {
    // Keep running in the tray; quitting is explicit.
  });

  process.on('uncaughtException', (e) => console.error('uncaught', e));
}
