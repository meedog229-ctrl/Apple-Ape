import fs from 'node:fs';
import path from 'node:path';
import type { LogEntry } from '../../shared/types';

/** Small rotating file logger + in-memory ring buffer for the UI. */
export class Logger {
  private ring: LogEntry[] = [];
  private stream: fs.WriteStream | null = null;
  listeners = new Set<(e: LogEntry) => void>();

  constructor(private dir: string | null) {
    if (dir) {
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, 'macrolith.log');
      try {
        if (fs.existsSync(file) && fs.statSync(file).size > 2 * 1024 * 1024) fs.renameSync(file, path.join(dir, 'macrolith.old.log'));
      } catch { /* ignore rotation failures */ }
      this.stream = fs.createWriteStream(file, { flags: 'a' });
    }
  }

  private write(level: LogEntry['level'], msg: string) {
    const e: LogEntry = { ts: Date.now(), level, msg };
    this.ring.push(e);
    if (this.ring.length > 500) this.ring.shift();
    this.stream?.write(`${new Date(e.ts).toISOString()} [${level.toUpperCase()}] ${msg}\n`);
    if (level === 'error') console.error(msg); else if (process.env.MACROLITH_DEBUG) console.log(msg);
    for (const l of this.listeners) l(e);
  }

  info(msg: string) { this.write('info', msg); }
  warn(msg: string) { this.write('warn', msg); }
  error(msg: string) { this.write('error', msg); }
  recent(): LogEntry[] { return [...this.ring]; }
  get directory() { return this.dir; }
  close() { this.stream?.end(); }
}
