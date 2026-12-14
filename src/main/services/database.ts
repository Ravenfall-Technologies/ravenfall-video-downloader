import fs from 'node:fs';
import path from 'node:path';
import initSqlJs, { type Database, type SqlJsStatic } from 'sql.js';
import type { DownloadJob, HistoryItem, UpdateHistoryEntry } from '../../shared/types';
import { logger } from './logger';

class DatabaseService {
  private SQL: SqlJsStatic | null = null;
  private db: Database | null = null;
  private dbPath = '';

  async init(userDataDir: string): Promise<void> {
    fs.mkdirSync(userDataDir, { recursive: true });
    this.dbPath = path.join(userDataDir, 'ravenfall.db');

    const wasmPath = require.resolve('sql.js/dist/sql-wasm.wasm');
    this.SQL = await initSqlJs({
      locateFile: () => wasmPath,
    });

    if (fs.existsSync(this.dbPath)) {
      const fileBuffer = fs.readFileSync(this.dbPath);
      this.db = new this.SQL.Database(fileBuffer);
      logger.info('Database', `Loaded SQLite database from ${this.dbPath}`);
    } else {
      this.db = new this.SQL.Database();
      logger.info('Database', `Created new SQLite database at ${this.dbPath}`);
    }

    this.createSchema();
    this.persist();
  }

  private getDb(): Database {
    if (!this.db) {
      throw new Error('Database has not been initialized');
    }
    return this.db;
  }

  private createSchema(): void {
    const db = this.getDb();
    db.run(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS history (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        url TEXT NOT NULL,
        thumbnail TEXT,
        extractor_key TEXT NOT NULL,
        download_date TEXT NOT NULL,
        file_location TEXT NOT NULL,
        file_size INTEGER,
        download_type TEXT NOT NULL,
        selected_quality TEXT NOT NULL,
        status TEXT NOT NULL,
        error_message TEXT
      );

      CREATE TABLE IF NOT EXISTS queue (
        id TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS update_history (
        id TEXT PRIMARY KEY,
        component_name TEXT NOT NULL,
        previous_version TEXT,
        new_version TEXT,
        update_date TEXT NOT NULL,
        update_source TEXT NOT NULL,
        download_status TEXT NOT NULL,
        verification_status TEXT NOT NULL,
        installation_status TEXT NOT NULL,
        rollback_status TEXT NOT NULL,
        error_details TEXT
      );
    `);
  }

  private persist(): void {
    const db = this.getDb();
    const data = db.export();
    const tempPath = `${this.dbPath}.tmp`;
    fs.writeFileSync(tempPath, Buffer.from(data));
    fs.renameSync(tempPath, this.dbPath);
  }

  getSetting<T>(key: string): T | null {
    const db = this.getDb();
    const stmt = db.prepare('SELECT value FROM settings WHERE key = ?');
    stmt.bind([key]);
    try {
      if (stmt.step()) {
        const row = stmt.getAsObject() as { value?: string };
        if (typeof row.value === 'string') {
          return JSON.parse(row.value) as T;
        }
      }
      return null;
    } finally {
      stmt.free();
    }
  }

  setSetting<T>(key: string, value: T): void {
    const db = this.getDb();
    const stmt = db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    );
    stmt.run([key, JSON.stringify(value)]);
    stmt.free();
    this.persist();
  }

  addHistoryItem(item: HistoryItem): void {
    const db = this.getDb();
    const stmt = db.prepare(`
      INSERT INTO history (
        id, title, url, thumbnail, extractor_key, download_date,
        file_location, file_size, download_type, selected_quality, status, error_message
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title,
        download_date = excluded.download_date,
        file_location = excluded.file_location,
        file_size = excluded.file_size,
        status = excluded.status,
        error_message = excluded.error_message
    `);
    stmt.run([
      item.id,
      item.title,
      item.url,
      item.thumbnail,
      item.extractorKey,
      item.downloadDate,
      item.fileLocation,
      item.fileSize,
      item.downloadType,
      item.selectedQuality,
      item.status,
      item.errorMessage,
    ]);
    stmt.free();
    this.persist();
  }

  listHistory(): HistoryItem[] {
    const db = this.getDb();
    const stmt = db.prepare('SELECT * FROM history ORDER BY download_date DESC LIMIT 500');
    const items: HistoryItem[] = [];
    try {
      while (stmt.step()) {
        const r = stmt.getAsObject() as Record<string, unknown>;
        items.push({
          id: String(r['id']),
          title: String(r['title']),
          url: String(r['url']),
          thumbnail: r['thumbnail'] ? String(r['thumbnail']) : null,
          extractorKey: String(r['extractor_key']),
          downloadDate: String(r['download_date']),
          fileLocation: String(r['file_location']),
          fileSize: typeof r['file_size'] === 'number' ? r['file_size'] : null,
          downloadType: r['download_type'] === 'audio' ? 'audio' : 'video',
          selectedQuality: String(r['selected_quality']),
          status:
            r['status'] === 'completed' || r['status'] === 'cancelled' ? r['status'] : 'failed',
          errorMessage: r['error_message'] ? String(r['error_message']) : null,
        });
      }
    } finally {
      stmt.free();
    }
    return items;
  }

  removeHistoryItem(id: string): boolean {
    const db = this.getDb();
    const stmt = db.prepare('DELETE FROM history WHERE id = ?');
    stmt.run([id]);
    stmt.free();
    const changes = db.getRowsModified();
    this.persist();
    return changes > 0;
  }

  clearHistory(): void {
    const db = this.getDb();
    db.run('DELETE FROM history');
    this.persist();
  }

  upsertQueueJob(job: DownloadJob): void {
    const db = this.getDb();
    const stmt = db.prepare(`
      INSERT INTO queue (id, payload, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at
    `);
    stmt.run([job.id, JSON.stringify(job), job.updatedAt]);
    stmt.free();
    this.persist();
  }

  removeQueueJob(id: string): boolean {
    const db = this.getDb();
    const stmt = db.prepare('DELETE FROM queue WHERE id = ?');
    stmt.run([id]);
    stmt.free();
    const changes = db.getRowsModified();
    this.persist();
    return changes > 0;
  }

  listQueueJobs(): DownloadJob[] {
    const db = this.getDb();
    const stmt = db.prepare('SELECT payload FROM queue ORDER BY updated_at ASC');
    const jobs: DownloadJob[] = [];
    try {
      while (stmt.step()) {
        const r = stmt.getAsObject() as { payload?: string };
        if (typeof r.payload === 'string') {
          try {
            jobs.push(JSON.parse(r.payload) as DownloadJob);
          } catch {
            // Skip malformed row
          }
        }
      }
    } finally {
      stmt.free();
    }
    return jobs;
  }

  close(): void {
    if (this.db) {
      this.persist();
      this.db.close();
      this.db = null;
    }
  }

  addUpdateHistoryEntry(entry: UpdateHistoryEntry): void {
    const db = this.getDb();
    const stmt = db.prepare(`
      INSERT INTO update_history (
        id, component_name, previous_version, new_version, update_date,
        update_source, download_status, verification_status, installation_status,
        rollback_status, error_details
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        new_version = excluded.new_version,
        update_date = excluded.update_date,
        download_status = excluded.download_status,
        verification_status = excluded.verification_status,
        installation_status = excluded.installation_status,
        rollback_status = excluded.rollback_status,
        error_details = excluded.error_details
    `);
    stmt.run([
      entry.id,
      entry.componentName,
      entry.previousVersion,
      entry.newVersion,
      entry.updateDate,
      entry.updateSource,
      entry.downloadStatus,
      entry.verificationStatus,
      entry.installationStatus,
      entry.rollbackStatus,
      entry.errorDetails,
    ]);
    stmt.free();
    this.persist();
  }

  listUpdateHistory(): UpdateHistoryEntry[] {
    const db = this.getDb();
    const stmt = db.prepare('SELECT * FROM update_history ORDER BY update_date DESC LIMIT 200');
    const items: UpdateHistoryEntry[] = [];
    try {
      while (stmt.step()) {
        const r = stmt.getAsObject() as Record<string, unknown>;
        items.push({
          id: String(r['id']),
          componentName: String(r['component_name']),
          previousVersion: r['previous_version'] ? String(r['previous_version']) : null,
          newVersion: r['new_version'] ? String(r['new_version']) : null,
          updateDate: String(r['update_date']),
          updateSource: String(r['update_source']),
          downloadStatus: String(r['download_status']),
          verificationStatus: String(r['verification_status']),
          installationStatus: String(r['installation_status']),
          rollbackStatus: String(r['rollback_status']),
          errorDetails: r['error_details'] ? String(r['error_details']) : null,
        });
      }
    } finally {
      stmt.free();
    }
    return items;
  }

  clearUpdateHistory(): void {
    const db = this.getDb();
    db.run('DELETE FROM update_history');
    this.persist();
  }
}

export const databaseService = new DatabaseService();
