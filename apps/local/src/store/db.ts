import { DatabaseSync, backup } from 'node:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { MIGRATIONS } from './migrations.ts';

export type SqlValue = string | number | bigint | null | Uint8Array;
export type Row = Record<string, SqlValue>;

/** 唯一可写库连接。事务短小、同步，期间不得等待网络或用户输入。 */
export class Store {
  readonly db: DatabaseSync;
  private depth = 0;

  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 2000;');
  }

  all(sql: string, ...params: SqlValue[]): Row[] {
    return this.db.prepare(sql).all(...params);
  }

  get(sql: string, ...params: SqlValue[]): Row | undefined {
    return this.db.prepare(sql).get(...params);
  }

  run(sql: string, ...params: SqlValue[]): number {
    return Number(this.db.prepare(sql).run(...params).changes);
  }

  /** 嵌套调用并入外层事务；任何异常都回滚整批写入。 */
  tx<T>(work: () => T): T {
    if (this.depth > 0) return work();
    this.db.exec('BEGIN IMMEDIATE');
    this.depth++;
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    } finally {
      this.depth--;
    }
  }

  schemaVersion(): number {
    const row = this.get('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations');
    return Number(row?.v ?? 0);
  }

  close(): void {
    this.db.close();
  }
}

export interface OpenResult {
  store: Store;
  appliedMigrations: number[];
  backupFile: string | null;
}

/** 打开数据目录中的库：先备份已有数据，再按版本迁移。迁移失败时不留下半升级状态。 */
export async function openStore(dataDir: string, clock: () => Date): Promise<OpenResult> {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const file = path.join(dataDir, 'journal.sqlite');
  const existed = existsSync(file);
  const store = new Store(file);
  store.db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
  const current = store.schemaVersion();
  const pending = MIGRATIONS.filter(migration => migration.version > current);
  let backupFile: string | null = null;
  if (existed && pending.length > 0) {
    mkdirSync(path.join(dataDir, 'backups'), { recursive: true, mode: 0o700 });
    backupFile = path.join(dataDir, 'backups', `pre-migration-v${current}-${clock().getTime()}.sqlite`);
    await backup(store.db, backupFile);
  }
  for (const migration of pending) {
    store.tx(() => {
      store.db.exec(migration.sql);
      store.run('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)', migration.version, clock().toISOString());
    });
  }
  return { store, appliedMigrations: pending.map(migration => migration.version), backupFile };
}
