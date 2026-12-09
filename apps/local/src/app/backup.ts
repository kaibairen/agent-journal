// journal-backup-v1 的结构校验、规范化引用与内容指纹。
// 备份是可移植 JSON：边界仍按 unknown 解析，能修复的引用问题进入 warnings，结构错误整批拒绝。
import { createHash } from 'node:crypto';
import type {
  BackupGoal, BackupRecord, BackupReview, BackupTask, BackupTaskChange, BackupWorkOrder, ImportReceipt, JournalBackup,
} from '../../../../packages/shared/src/contracts.ts';
import { isLocalDate, isLocalTime, isPeriodStart, isTimeZone } from '../../../../packages/shared/src/dates.ts';
import { invalid } from '../domain/errors.ts';

type UnknownRecord = Record<string, unknown>;
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function fail(path: string, message: string): never {
  throw invalid(`备份文件 ${path} ${message}。`, 'invalid_backup');
}

function objectValue(value: unknown, path: string): UnknownRecord {
  if (!isRecord(value)) fail(path, '必须是对象');
  return value;
}

function requiredKeys(value: UnknownRecord, keys: readonly string[], path: string): void {
  const unknown = Object.keys(value).filter(key => !keys.includes(key));
  if (unknown.length > 0) fail(path, `含不支持的字段 ${unknown.join('、')}`);
  for (const key of keys) {
    if (!Object.hasOwn(value, key)) fail(path, `缺少字段 ${key}`);
  }
}

function textValue(value: unknown, path: string, max: number, min = 1): string {
  if (typeof value !== 'string') fail(path, '必须是字符串');
  if (value.length < min) fail(path, min === 1 ? '不能为空' : `不能少于 ${min} 个字符`);
  if (value.length > max) fail(path, `不能超过 ${max} 个字符`);
  return value;
}

function nullableTextValue(value: unknown, path: string, max: number, min = 1): string | null {
  if (value === null) return null;
  return textValue(value, path, max, min);
}

function idValue(value: unknown, path: string): string {
  return textValue(value, path, 200);
}

function nullableIdValue(value: unknown, path: string): string | null {
  if (value === null) return null;
  return idValue(value, path);
}

function boolValue(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') fail(path, '必须是布尔值');
  return value;
}

function integerValue(value: unknown, path: string, min: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > Number.MAX_SAFE_INTEGER) {
    fail(path, `必须是不小于 ${min} 的安全整数`);
  }
  return value;
}

function oneOfValue<T extends string>(value: unknown, path: string, options: readonly T[]): T {
  const match = options.find(option => option === value);
  if (match === undefined) fail(path, `必须是 ${options.join(' / ')}`);
  return match;
}

function arrayValue(value: unknown, path: string): unknown[] {
  if (!isUnknownArray(value)) fail(path, '必须是数组');
  return value;
}

function dateValue(value: unknown, path: string): string {
  if (!isLocalDate(value)) fail(path, '必须是 YYYY-MM-DD 日期');
  return value;
}

function nullableDateValue(value: unknown, path: string): string | null {
  if (value === null) return null;
  return dateValue(value, path);
}

function nullableTimeValue(value: unknown, path: string): string | null {
  if (value === null) return null;
  if (!isLocalTime(value)) fail(path, '必须是 HH:mm 或 null');
  return value;
}

function timestampValue(value: unknown, path: string): string {
  if (typeof value !== 'string' || !ISO_DATE_TIME.test(value) || Number.isNaN(Date.parse(value))) fail(path, '必须是有效的日期时间');
  return new Date(value).toISOString();
}

function nullableTimestampValue(value: unknown, path: string): string | null {
  if (value === null) return null;
  return timestampValue(value, path);
}

function timeZoneValue(value: unknown, path: string): string {
  if (!isTimeZone(value)) fail(path, '必须是 IANA 时区');
  return value;
}

function nullableTimeZoneValue(value: unknown, path: string): string | null {
  if (value === null) return null;
  return timeZoneValue(value, path);
}

function jsonTextValue(value: unknown, path: string): string {
  const text = textValue(value, path, 200_000);
  try {
    JSON.parse(text);
  } catch {
    fail(path, '必须是有效的 JSON 文本');
  }
  return text;
}

function nullableJsonTextValue(value: unknown, path: string): string | null {
  if (value === null) return null;
  return jsonTextValue(value, path);
}

function parseBackupGoal(value: unknown, path: string): BackupGoal {
  const row = objectValue(value, path);
  requiredKeys(row, ['id', 'name', 'color', 'archived', 'revision', 'created_at', 'updated_at'], path);
  return {
    id: idValue(row.id, `${path}.id`),
    name: textValue(row.name, `${path}.name`, 80),
    color: textValue(row.color, `${path}.color`, 40),
    archived: boolValue(row.archived, `${path}.archived`),
    revision: integerValue(row.revision, `${path}.revision`, 1),
    created_at: timestampValue(row.created_at, `${path}.created_at`),
    updated_at: timestampValue(row.updated_at, `${path}.updated_at`),
  };
}

function parseBackupTaskChange(value: unknown, path: string): BackupTaskChange {
  const row = objectValue(value, path);
  requiredKeys(row, ['revision', 'kind', 'before_json', 'after_json', 'actor', 'at'], path);
  return {
    revision: integerValue(row.revision, `${path}.revision`, 1),
    kind: oneOfValue(row.kind, `${path}.kind`, ['create', 'edit', 'complete', 'reopen', 'import'] as const),
    before_json: nullableJsonTextValue(row.before_json, `${path}.before_json`),
    after_json: jsonTextValue(row.after_json, `${path}.after_json`),
    actor: textValue(row.actor, `${path}.actor`, 80),
    at: timestampValue(row.at, `${path}.at`),
  };
}

function parseBackupTask(value: unknown, path: string): BackupTask {
  const row = objectValue(value, path);
  requiredKeys(row, [
    'id', 'title', 'goal_id', 'executor', 'original_planned_for', 'planned_for', 'local_time', 'status', 'completed_at',
    'completion_known', 'related_record_id', 'revision', 'created_at', 'updated_at', 'task_changes',
  ], path);
  const plannedFor = nullableDateValue(row.planned_for, `${path}.planned_for`);
  const localTime = nullableTimeValue(row.local_time, `${path}.local_time`);
  const status = oneOfValue(row.status, `${path}.status`, ['open', 'done'] as const);
  const completedAt = nullableTimestampValue(row.completed_at, `${path}.completed_at`);
  const completionKnown = boolValue(row.completion_known, `${path}.completion_known`);
  if (plannedFor === null && localTime !== null) fail(`${path}.local_time`, '不能在没有计划日时设置');
  if (status === 'open' && completedAt !== null) fail(`${path}.completed_at`, '不能在未完成任务上保留完成时间');
  if (status === 'done' && completionKnown && completedAt === null) fail(`${path}.completed_at`, '已完成任务缺少完成时间');
  if (status === 'done' && !completionKnown && completedAt !== null) fail(`${path}.completed_at`, '完成时间未知的任务不能保留完成时刻');
  const changes = arrayValue(row.task_changes, `${path}.task_changes`)
    .map((entry, index) => parseBackupTaskChange(entry, `${path}.task_changes[${index}]`));
  const revisions = new Set<number>();
  for (const change of changes) {
    if (revisions.has(change.revision)) fail(`${path}.task_changes`, `修订 ${change.revision} 重复`);
    revisions.add(change.revision);
  }
  return {
    id: idValue(row.id, `${path}.id`),
    title: textValue(row.title, `${path}.title`, 200),
    goal_id: nullableIdValue(row.goal_id, `${path}.goal_id`),
    executor: oneOfValue(row.executor, `${path}.executor`, ['me', 'agent'] as const),
    original_planned_for: nullableDateValue(row.original_planned_for, `${path}.original_planned_for`),
    planned_for: plannedFor,
    local_time: localTime,
    status,
    completed_at: completedAt,
    completion_known: completionKnown,
    related_record_id: nullableIdValue(row.related_record_id, `${path}.related_record_id`),
    revision: integerValue(row.revision, `${path}.revision`, 1),
    created_at: timestampValue(row.created_at, `${path}.created_at`),
    updated_at: timestampValue(row.updated_at, `${path}.updated_at`),
    task_changes: changes,
  };
}

function parseBackupRecord(value: unknown, path: string): BackupRecord {
  const row = objectValue(value, path);
  requiredKeys(row, ['id', 'goal_id', 'text', 'occurred_on', 'task_id', 'revision', 'created_at'], path);
  return {
    id: idValue(row.id, `${path}.id`),
    goal_id: nullableIdValue(row.goal_id, `${path}.goal_id`),
    text: textValue(row.text, `${path}.text`, 4000),
    occurred_on: dateValue(row.occurred_on, `${path}.occurred_on`),
    task_id: nullableIdValue(row.task_id, `${path}.task_id`),
    revision: integerValue(row.revision, `${path}.revision`, 1),
    created_at: timestampValue(row.created_at, `${path}.created_at`),
  };
}

function parseBackupReview(value: unknown, path: string): BackupReview {
  const row = objectValue(value, path);
  requiredKeys(row, ['id', 'period', 'start', 'timezone', 'revision', 'draft', 'final_text', 'created_at', 'updated_at'], path);
  const period = oneOfValue(row.period, `${path}.period`, ['week', 'month'] as const);
  const start = dateValue(row.start, `${path}.start`);
  if (!isPeriodStart(period, start)) fail(`${path}.start`, period === 'week' ? '必须是周一' : '必须是当月 1 日');
  return {
    id: idValue(row.id, `${path}.id`),
    period,
    start,
    timezone: timeZoneValue(row.timezone, `${path}.timezone`),
    revision: integerValue(row.revision, `${path}.revision`, 1),
    draft: nullableTextValue(row.draft, `${path}.draft`, 4000, 0),
    final_text: nullableTextValue(row.final_text, `${path}.final_text`, 4000, 0),
    created_at: timestampValue(row.created_at, `${path}.created_at`),
    updated_at: timestampValue(row.updated_at, `${path}.updated_at`),
  };
}

function parseBackupWorkOrder(value: unknown, path: string): BackupWorkOrder {
  const row = objectValue(value, path);
  requiredKeys(row, ['id', 'task_id', 'plan_version', 'status', 'scheduled_at', 'timezone', 'created_at', 'updated_at'], path);
  return {
    id: idValue(row.id, `${path}.id`),
    task_id: idValue(row.task_id, `${path}.task_id`),
    plan_version: integerValue(row.plan_version, `${path}.plan_version`, 1),
    status: oneOfValue(row.status, `${path}.status`, ['draft', 'scheduled', 'running', 'awaiting_review', 'accepted', 'rejected', 'blocked', 'failed'] as const),
    scheduled_at: nullableTimestampValue(row.scheduled_at, `${path}.scheduled_at`),
    timezone: nullableTimeZoneValue(row.timezone, `${path}.timezone`),
    created_at: timestampValue(row.created_at, `${path}.created_at`),
    updated_at: timestampValue(row.updated_at, `${path}.updated_at`),
  };
}

function rejectDuplicateIds(ids: readonly string[], path: string): void {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) fail(path, `ID ${id} 重复`);
    seen.add(id);
  }
}

/** 解析并规范化整份备份。不同类型允许同数字或同字符串 ID，互不占位。 */
export function parseJournalBackup(value: unknown): JournalBackup {
  const root = objectValue(value, '根对象');
  requiredKeys(root, ['format', 'schema_version', 'exported_at', 'goals', 'tasks', 'records', 'reviews', 'work_orders'], '根对象');
  oneOfValue(root.format, 'format', ['journal-backup-v1'] as const);
  const schemaVersion = integerValue(root.schema_version, 'schema_version', 1);
  if (schemaVersion !== 1) fail('schema_version', '版本不受支持，当前只能恢复 1');
  const backup: JournalBackup = {
    format: 'journal-backup-v1',
    schema_version: schemaVersion,
    exported_at: timestampValue(root.exported_at, 'exported_at'),
    goals: arrayValue(root.goals, 'goals').map((entry, index) => parseBackupGoal(entry, `goals[${index}]`)),
    tasks: arrayValue(root.tasks, 'tasks').map((entry, index) => parseBackupTask(entry, `tasks[${index}]`)),
    records: arrayValue(root.records, 'records').map((entry, index) => parseBackupRecord(entry, `records[${index}]`)),
    reviews: arrayValue(root.reviews, 'reviews').map((entry, index) => parseBackupReview(entry, `reviews[${index}]`)),
    work_orders: arrayValue(root.work_orders, 'work_orders').map((entry, index) => parseBackupWorkOrder(entry, `work_orders[${index}]`)),
  };
  rejectDuplicateIds(backup.goals.map(goal => goal.id), 'goals');
  rejectDuplicateIds(backup.tasks.map(task => task.id), 'tasks');
  rejectDuplicateIds(backup.records.map(record => record.id), 'records');
  rejectDuplicateIds(backup.reviews.map(review => review.id), 'reviews');
  rejectDuplicateIds(backup.work_orders.map(order => order.id), 'work_orders');

  const reviewKeys = new Set<string>();
  for (const review of backup.reviews) {
    const key = `${review.period}\0${review.start}\0${review.timezone}`;
    if (reviewKeys.has(key)) fail('reviews', `周期 ${review.period} ${review.start} 重复`);
    reviewKeys.add(key);
  }

  const tasksById = new Map<string, BackupTask>();
  for (const task of backup.tasks) tasksById.set(task.id, task);
  const orderTaskIds = new Set<string>();
  for (const order of backup.work_orders) {
    const task = tasksById.get(order.task_id);
    if (task === undefined) fail('work_orders', `工作单 ${order.id} 引用了备份中不存在的任务 ${order.task_id}`);
    if (task.executor !== 'agent') fail('work_orders', `工作单 ${order.id} 属于个人任务 ${order.task_id}`);
    if (orderTaskIds.has(order.task_id)) fail('work_orders', `任务 ${order.task_id} 有多张工作单`);
    orderTaskIds.add(order.task_id);
  }
  for (const task of backup.tasks) {
    if (task.executor === 'agent' && !orderTaskIds.has(task.id)) fail('tasks', `智能体任务 ${task.id} 缺少工作单`);
  }
  return backup;
}

function stableJson(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('备份指纹不支持非有限数字');
    return JSON.stringify(value);
  }
  if (isUnknownArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  }
  throw new TypeError('备份指纹只支持 JSON 值');
}

/** exported_at 不参与指纹：同一批业务数据在不同时间导出仍视为同一内容。 */
export function backupFingerprint(backup: JournalBackup): string {
  const content = {
    format: backup.format,
    schema_version: backup.schema_version,
    goals: backup.goals,
    tasks: backup.tasks,
    records: backup.records,
    reviews: backup.reviews,
    work_orders: backup.work_orders,
  };
  return createHash('sha256').update(stableJson(content)).digest('hex');
}

export type ImportEntityType = 'goal' | 'task' | 'record' | 'review';

export function importRef(type: ImportEntityType, id: string): string {
  return `${type}:${id}`;
}

/** 同字符串 ID 在不同类型间可能同时存在，因此候选用类型命名空间区分。 */
export function candidateRefs(backup: JournalBackup): string[] {
  return [
    ...backup.goals.map(goal => importRef('goal', goal.id)),
    ...backup.tasks.map(task => importRef('task', task.id)),
    ...backup.records.map(record => importRef('record', record.id)),
    ...backup.reviews.map(review => importRef('review', review.id)),
  ];
}

export function parseImportReceipt(value: unknown): ImportReceipt | null {
  if (!isRecord(value)) return null;
  const batchId = value.batch_id;
  const created = value.created;
  const skipped = value.skipped;
  const warnings = value.warnings;
  if (typeof batchId !== 'string' || batchId === '') return null;
  if (typeof created !== 'number' || !Number.isInteger(created) || created < 0) return null;
  if (typeof skipped !== 'number' || !Number.isInteger(skipped) || skipped < 0) return null;
  if (!isUnknownArray(warnings)) return null;
  const checkedWarnings: string[] = [];
  for (const warning of warnings) {
    if (typeof warning !== 'string' || warning.length === 0) return null;
    checkedWarnings.push(warning);
  }
  return { batch_id: batchId, created, skipped, warnings: checkedWarnings };
}
