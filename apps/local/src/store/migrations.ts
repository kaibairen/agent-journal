// 有版本的 SQLite 迁移。已发布的版本只追加，不修改。
// 稳定 ID 为字符串；seq 只用于分页与同刻稳定排序，不对外暴露。

export interface Migration {
  version: number;
  sql: string;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    sql: `
CREATE TABLE goals (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  color TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE tasks (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  goal_id TEXT REFERENCES goals(id),
  executor TEXT NOT NULL CHECK (executor IN ('me', 'agent')),
  original_planned_for TEXT,
  planned_for TEXT,
  local_time TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')),
  completed_at TEXT,
  completion_known INTEGER NOT NULL DEFAULT 1 CHECK (completion_known IN (0, 1)),
  related_record_id TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (local_time IS NULL OR planned_for IS NOT NULL),
  CHECK (status = 'done' OR completed_at IS NULL),
  CHECK (status = 'open' OR completed_at IS NOT NULL OR completion_known = 0)
);
CREATE INDEX tasks_agenda ON tasks (planned_for, goal_id, executor, seq);
CREATE INDEX tasks_completed ON tasks (completed_at);
CREATE INDEX tasks_original ON tasks (original_planned_for);

CREATE TABLE task_changes (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT NOT NULL REFERENCES tasks(id),
  revision INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('create', 'edit', 'complete', 'reopen', 'import')),
  before_json TEXT,
  after_json TEXT NOT NULL,
  actor TEXT NOT NULL,
  at TEXT NOT NULL,
  UNIQUE (task_id, revision)
);
CREATE INDEX task_changes_decisions ON task_changes (task_id, kind, at);

CREATE TABLE work_orders (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  task_id TEXT NOT NULL UNIQUE REFERENCES tasks(id),
  plan_version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'scheduled', 'running', 'awaiting_review', 'accepted', 'rejected', 'blocked', 'failed')),
  scheduled_at TEXT,
  timezone TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE records (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  goal_id TEXT REFERENCES goals(id),
  text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 4000),
  occurred_on TEXT NOT NULL,
  task_id TEXT REFERENCES tasks(id),
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE INDEX records_by_day ON records (occurred_on, goal_id, seq);

CREATE TABLE reviews (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  period TEXT NOT NULL CHECK (period IN ('week', 'month')),
  start TEXT NOT NULL,
  timezone TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  draft TEXT,
  final_text TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (period, start, timezone)
);

CREATE TABLE idempotency_receipts (
  principal TEXT NOT NULL,
  operation TEXT NOT NULL,
  key TEXT NOT NULL,
  body_hash TEXT NOT NULL,
  status INTEGER NOT NULL,
  response TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (principal, operation, key)
);

CREATE TABLE owner_sessions (
  token_hash TEXT PRIMARY KEY,
  csrf_token TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE import_batches (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  revision INTEGER NOT NULL DEFAULT 1,
  format TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  timezone TEXT NOT NULL,
  payload TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('previewed', 'applied')),
  result TEXT,
  created_at TEXT NOT NULL,
  applied_at TEXT
);

CREATE TABLE import_refs (
  source_namespace TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  old_id TEXT NOT NULL,
  new_id TEXT NOT NULL,
  batch_id TEXT NOT NULL REFERENCES import_batches(id),
  PRIMARY KEY (source_namespace, entity_type, old_id)
);
`,
  },
];
