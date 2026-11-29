/**
 * Persistent storage on SQLite (sql.js / WebAssembly build).
 *
 * Why sql.js rather than a native driver: it needs no per-Electron-version native rebuild, so the
 * Windows installer can be produced on any build machine and the app never fails to start because
 * of an ABI mismatch. The whole database is tiny (macros are JSON documents), so we keep it in
 * memory and persist with an atomic write (temp file + rename) shortly after each change.
 */
import fs from 'node:fs';
import path from 'node:path';
import initSqlJs, { type Database, type SqlJsStatic } from 'sql.js';
import {
  DEFAULT_PROFILE_ID, defaultSettings, newProfile, sanitizeMacro, sanitizeProfile, sanitizeSettings,
} from '../../shared/model';
import type { Macro, Profile, Settings } from '../../shared/types';

const SCHEMA_VERSION = 1;
let SQL: SqlJsStatic | null = null;

export class Store {
  private db!: Database;
  private saveTimer: NodeJS.Timeout | null = null;
  private dirty = false;
  onError: (msg: string) => void = () => {};

  private constructor(readonly file: string) {}

  static async open(file: string, wasmPath?: string): Promise<Store> {
    if (!SQL) SQL = await initSqlJs(wasmPath ? { locateFile: () => wasmPath } : undefined);
    const s = new Store(file);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    let data: Uint8Array | undefined;
    if (fs.existsSync(file)) {
      try {
        data = fs.readFileSync(file);
        s.db = new SQL.Database(data);
        s.db.exec('SELECT 1 FROM meta LIMIT 1');
      } catch {
        // Corrupt file: keep a copy for forensics and start fresh rather than refusing to launch.
        const bad = `${file}.corrupt-${Date.now()}`;
        fs.copyFileSync(file, bad);
        s.db = new SQL.Database();
        s.onError(`Database was unreadable; a copy was kept at ${bad}`);
      }
    } else {
      s.db = new SQL.Database();
    }
    s.migrate();
    return s;
  }

  private migrate() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS profiles (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, data TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS macros (
        id TEXT PRIMARY KEY, profile_id TEXT NOT NULL, name TEXT NOT NULL, data TEXT NOT NULL,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_macros_profile ON macros(profile_id);
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `);
    this.db.run('INSERT OR IGNORE INTO meta(key, value) VALUES (?, ?)', ['schema_version', String(SCHEMA_VERSION)]);
    if (this.listProfiles().length === 0) {
      const now = Date.now();
      const base = [
        { ...newProfile('Gaming', DEFAULT_PROFILE_ID), icon: 'gamepad', description: 'Game binds and combos' },
        { ...newProfile('Productivity', 'productivity'), icon: 'briefcase', description: 'Office and desktop automation' },
        { ...newProfile('Personal', 'personal'), icon: 'user', description: 'Everything else' },
      ];
      for (const p of base) this.saveProfile({ ...p, createdAt: now, updatedAt: now });
    }
    this.markDirty();
  }

  /* ------------------------------- persistence ------------------------------- */

  private markDirty() {
    this.dirty = true;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => { this.saveTimer = null; this.flush(); }, 300);
  }

  flush() {
    if (!this.dirty) return;
    try {
      const bytes = this.db.export();
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, bytes);
      fs.renameSync(tmp, this.file);
      this.dirty = false;
    } catch (e) {
      this.onError(`Failed to save database: ${String(e)}`);
    }
  }

  /** Raw database bytes (for backups). */
  exportBytes(): Uint8Array {
    return this.db.export();
  }

  /** Replace the database with a backup. Validates before swapping. */
  restoreBytes(bytes: Uint8Array) {
    const test = new SQL!.Database(bytes);
    try {
      test.exec('SELECT count(*) FROM macros; SELECT count(*) FROM profiles; SELECT count(*) FROM settings;');
    } catch {
      test.close();
      throw new Error('The selected file is not a Macrolith backup');
    }
    this.db.close();
    this.db = test;
    this.migrate();
    this.flush();
  }

  close() {
    this.flush();
    this.db.close();
  }

  /* --------------------------------- queries --------------------------------- */

  private all<T>(sql: string, params: (string | number)[] = []): T[] {
    const st = this.db.prepare(sql);
    try {
      st.bind(params);
      const out: T[] = [];
      while (st.step()) out.push(st.getAsObject() as T);
      return out;
    } finally {
      st.free();
    }
  }

  listProfiles(): Profile[] {
    return this.all<{ data: string }>('SELECT data FROM profiles ORDER BY created_at').map((r) => sanitizeProfile(JSON.parse(r.data)));
  }

  saveProfile(p: Profile): Profile {
    const clean = sanitizeProfile(p);
    this.db.run(
      'INSERT INTO profiles(id, name, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?) ' +
      'ON CONFLICT(id) DO UPDATE SET name=excluded.name, data=excluded.data, updated_at=excluded.updated_at',
      [clean.id, clean.name, JSON.stringify(clean), clean.createdAt, clean.updatedAt],
    );
    this.markDirty();
    return clean;
  }

  /** Deletes a profile; its macros move to `moveTo` (or are deleted when null). */
  deleteProfile(id: string, moveTo: string | null) {
    if (moveTo) {
      for (const m of this.listMacros(id)) this.saveMacro({ ...m, profileId: moveTo });
    } else {
      this.db.run('DELETE FROM macros WHERE profile_id = ?', [id]);
    }
    this.db.run('DELETE FROM profiles WHERE id = ?', [id]);
    this.markDirty();
  }

  listMacros(profileId?: string): Macro[] {
    const rows = profileId
      ? this.all<{ data: string; profile_id: string }>('SELECT data, profile_id FROM macros WHERE profile_id = ? ORDER BY name COLLATE NOCASE', [profileId])
      : this.all<{ data: string; profile_id: string }>('SELECT data, profile_id FROM macros ORDER BY name COLLATE NOCASE');
    const out: Macro[] = [];
    for (const r of rows) {
      try { out.push(sanitizeMacro(JSON.parse(r.data), r.profile_id)); } catch (e) { this.onError(`Skipping unreadable macro: ${String(e)}`); }
    }
    return out;
  }

  getMacro(id: string): Macro | undefined {
    const r = this.all<{ data: string; profile_id: string }>('SELECT data, profile_id FROM macros WHERE id = ?', [id])[0];
    return r ? sanitizeMacro(JSON.parse(r.data), r.profile_id) : undefined;
  }

  saveMacro(m: Macro): Macro {
    const clean = sanitizeMacro(m, m.profileId || DEFAULT_PROFILE_ID);
    this.db.run(
      'INSERT INTO macros(id, profile_id, name, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) ' +
      'ON CONFLICT(id) DO UPDATE SET profile_id=excluded.profile_id, name=excluded.name, data=excluded.data, updated_at=excluded.updated_at',
      [clean.id, clean.profileId, clean.name, JSON.stringify(clean), clean.createdAt, clean.updatedAt],
    );
    this.markDirty();
    return clean;
  }

  deleteMacro(id: string) {
    this.db.run('DELETE FROM macros WHERE id = ?', [id]);
    this.markDirty();
  }

  getSettings(): Settings {
    const r = this.all<{ value: string }>('SELECT value FROM settings WHERE key = ?', ['app'])[0];
    if (!r) return defaultSettings();
    try { return sanitizeSettings(JSON.parse(r.value)); } catch { return defaultSettings(); }
  }

  saveSettings(s: Settings): Settings {
    const clean = sanitizeSettings(s);
    this.db.run('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', ['app', JSON.stringify(clean)]);
    this.markDirty();
    return clean;
  }
}

/** Keep the newest `keep` automatic backups in `dir`. */
export function writeAutoBackup(store: Store, dir: string, keep = 10): string {
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = path.join(dir, `auto-${stamp}.mlbak`);
  fs.writeFileSync(file, store.exportBytes());
  const files = fs.readdirSync(dir).filter((f) => f.startsWith('auto-') && f.endsWith('.mlbak')).sort();
  for (const f of files.slice(0, Math.max(0, files.length - keep))) fs.rmSync(path.join(dir, f), { force: true });
  return file;
}
