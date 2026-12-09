// HTTP 传输类型，与 docs/api/openapi.yaml 的同名 schema 对应。字段使用 snake_case。
// JournalBackup 是 M0 先行实现的可移植备份格式，尚未写入 OpenAPI。
// 这里只描述线上的数据形状；业务规则在本机服务的领域层，浏览器不据此推断权限。

export type Executor = 'me' | 'agent';
export type TaskStatus = 'open' | 'done';
export type WorkOrderStatus = 'draft' | 'scheduled' | 'running' | 'awaiting_review' | 'accepted' | 'rejected' | 'blocked' | 'failed';
export type ReviewPeriod = 'week' | 'month';

export interface Goal {
  id: string;
  name: string;
  color: string;
  archived: boolean;
  revision: number;
}

export interface Task {
  id: string;
  title: string;
  goal_id: string | null;
  executor: Executor;
  planned_for: string | null;
  local_time: string | null;
  original_planned_for: string | null;
  completed_at: string | null;
  status: TaskStatus;
  revision: number;
  work_order_id: string | null;
  related_record_id: string | null;
}

export interface JournalRecord {
  id: string;
  goal_id: string | null;
  text: string;
  occurred_on: string;
  created_at: string;
  task_id: string | null;
  revision: number;
}

export interface AgendaTask {
  task: Task;
  order_status: WorkOrderStatus | null;
  local_start: string | null;
}

export interface Agenda {
  tasks: AgendaTask[];
  records: JournalRecord[];
}

export interface Page<T> {
  items: T[];
  next_cursor: string | null;
}

export interface WorkOrder {
  id: string;
  task_id: string;
  plan_version: number;
  status: WorkOrderStatus;
  scheduled_at: string | null;
  timezone: string | null;
  task_revision: number;
  policy: null;
  delivery: null;
  activity: { at: string; message: string }[];
}

export interface Review {
  id: string;
  period: ReviewPeriod;
  start: string;
  timezone: string;
  revision: number;
  original_count: number;
  done_by_period_end: number;
  completed_in_period: number;
  draft: string | null;
  final_text: string | null;
  source_ids: string[];
}

export interface Session {
  csrf_token: string;
  today: string;
  now: string;
}

export interface ErrorEnvelope {
  error: { code: string; message: string; retryable: boolean };
  request_id: string;
}

export interface ImportPreview {
  id: string;
  revision: number;
  fingerprint: string;
  counts: { goals: number; tasks: number; records: number; reviews: number };
  warnings: string[];
  conflicting_refs: string[];
  candidate_refs: string[];
}

export interface ImportReceipt {
  batch_id: string;
  created: number;
  skipped: number;
  warnings: string[];
}

export interface Backup {
  backup_ref: string;
  schema_version: number;
  sha256: string;
}

export interface BackupGoal {
  id: string;
  name: string;
  color: string;
  archived: boolean;
  revision: number;
  created_at: string;
  updated_at: string;
}

export interface BackupTaskChange {
  revision: number;
  kind: 'create' | 'edit' | 'complete' | 'reopen' | 'import';
  before_json: string | null;
  after_json: string;
  actor: string;
  at: string;
}

export interface BackupTask {
  id: string;
  title: string;
  goal_id: string | null;
  executor: Executor;
  original_planned_for: string | null;
  planned_for: string | null;
  local_time: string | null;
  status: TaskStatus;
  completed_at: string | null;
  completion_known: boolean;
  related_record_id: string | null;
  revision: number;
  created_at: string;
  updated_at: string;
  task_changes: BackupTaskChange[];
}

export interface BackupRecord {
  id: string;
  goal_id: string | null;
  text: string;
  occurred_on: string;
  task_id: string | null;
  revision: number;
  created_at: string;
}

export interface BackupReview {
  id: string;
  period: ReviewPeriod;
  start: string;
  timezone: string;
  revision: number;
  draft: string | null;
  final_text: string | null;
  created_at: string;
  updated_at: string;
}

export interface BackupWorkOrder {
  id: string;
  task_id: string;
  plan_version: number;
  status: WorkOrderStatus;
  scheduled_at: string | null;
  timezone: string | null;
  created_at: string;
  updated_at: string;
}

/** journal-backup-v1 的可移植 JSON 快照；不含会话、幂等回执或导入批次。 */
export interface JournalBackup {
  format: 'journal-backup-v1';
  schema_version: number;
  exported_at: string;
  goals: BackupGoal[];
  tasks: BackupTask[];
  records: BackupRecord[];
  reviews: BackupReview[];
  work_orders: BackupWorkOrder[];
}

/** 无项目（日常）在查询参数中的保留值。 */
export const DAILY_GOAL = '~daily';
