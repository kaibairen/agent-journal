// 应用层：每个写命令都在一个短事务内完成校验、写入和历史记录。
// 个人任务与智能体任务共用 Task；只有智能体任务带工作单，完成方式互不串用。
import { randomUUID } from 'node:crypto';
import type {
  Agenda, AgendaTask, BackupGoal, BackupRecord, BackupReview, BackupTask, BackupTaskChange, BackupWorkOrder, Executor, Goal,
  ImportPreview, ImportReceipt, JournalBackup, JournalRecord, Page, Review, ReviewPeriod, Task, WorkOrder, WorkOrderStatus,
} from '../../../../packages/shared/src/contracts.ts';
import { DAILY_GOAL } from '../../../../packages/shared/src/contracts.ts';
import {
  daysBetween, isPeriodStart, localTimeOf, periodEnd, startOfLocalDay,
} from '../../../../packages/shared/src/dates.ts';
import { conflict, invalid, notFound } from '../domain/errors.ts';
import { periodStats } from '../domain/review-stats.ts';
import { backupFingerprint, candidateRefs, importRef, parseImportReceipt, parseJournalBackup } from './backup.ts';
import type { ImportEntityType } from './backup.ts';
import type { Decision } from '../domain/review-stats.ts';
import type { Row, SqlValue, Store } from '../store/db.ts';
import { decodeCursor, encodeCursor, integer, nullableText, pick, text } from '../store/rows.ts';

const GOAL_COLORS = ['#2d50b5', '#3e7a4e', '#7a4e9e', '#b0713a', '#a04e5e', '#2f7f86'];
const ORDER_STATUSES: readonly WorkOrderStatus[] = ['draft', 'scheduled', 'running', 'awaiting_review', 'accepted', 'rejected', 'blocked', 'failed'];
const MAX_AGENDA_DAYS = 31;

export const newId = (prefix: string): string => `${prefix}_${randomUUID().replaceAll('-', '')}`;

export interface CreateTaskInput {
  title: string;
  goalId: string | null;
  executor: Executor;
  plannedFor: string | null;
  localTime: string | null;
}

export interface TaskPatch {
  expectedRevision: number;
  title?: string;
  goalId?: string | null;
  plannedFor?: string | null;
  localTime?: string | null;
}

export interface TaskFilter {
  cursor?: string;
  limit: number;
  unscheduled?: boolean;
  executor?: Executor;
  status?: 'open' | 'done';
  plannedBefore?: string;
  goalId?: string;
}

export interface AgendaQuery {
  from: string;
  until: string;
  timeZone: string;
  executor?: Executor;
  goalId?: string;
}

export interface RecordFilter {
  cursor?: string;
  limit: number;
  goalId?: string;
  from?: string;
  until?: string;
}

export interface ApplyImportInput {
  expectedRevision: number;
  fingerprint: string;
  selectedRefs: string[];
}

interface ImportBatch {
  id: string;
  revision: number;
  fingerprint: string;
  payload: string;
  status: 'previewed' | 'applied';
  result: string | null;
}

function toGoal(row: Row): Goal {
  return {
    id: text(row, 'id'),
    name: text(row, 'name'),
    color: text(row, 'color'),
    archived: integer(row, 'archived') === 1,
    revision: integer(row, 'revision'),
  };
}

function toTask(row: Row): Task {
  return {
    id: text(row, 'id'),
    title: text(row, 'title'),
    goal_id: nullableText(row, 'goal_id'),
    executor: pick(row, 'executor', ['me', 'agent']),
    planned_for: nullableText(row, 'planned_for'),
    local_time: nullableText(row, 'local_time'),
    original_planned_for: nullableText(row, 'original_planned_for'),
    completed_at: nullableText(row, 'completed_at'),
    status: pick(row, 'status', ['open', 'done']),
    revision: integer(row, 'revision'),
    work_order_id: nullableText(row, 'work_order_id'),
    related_record_id: nullableText(row, 'related_record_id'),
  };
}

function toRecord(row: Row): JournalRecord {
  return {
    id: text(row, 'id'),
    goal_id: nullableText(row, 'goal_id'),
    text: text(row, 'text'),
    occurred_on: text(row, 'occurred_on'),
    created_at: text(row, 'created_at'),
    task_id: nullableText(row, 'task_id'),
    revision: integer(row, 'revision'),
  };
}

function toBackupGoal(row: Row): BackupGoal {
  return {
    id: text(row, 'id'),
    name: text(row, 'name'),
    color: text(row, 'color'),
    archived: integer(row, 'archived') === 1,
    revision: integer(row, 'revision'),
    created_at: text(row, 'created_at'),
    updated_at: text(row, 'updated_at'),
  };
}

function toBackupTaskChange(row: Row): BackupTaskChange {
  return {
    revision: integer(row, 'revision'),
    kind: pick(row, 'kind', ['create', 'edit', 'complete', 'reopen', 'import']),
    before_json: nullableText(row, 'before_json'),
    after_json: text(row, 'after_json'),
    actor: text(row, 'actor'),
    at: text(row, 'at'),
  };
}

function toBackupTask(row: Row, changes: BackupTaskChange[]): BackupTask {
  return {
    id: text(row, 'id'),
    title: text(row, 'title'),
    goal_id: nullableText(row, 'goal_id'),
    executor: pick(row, 'executor', ['me', 'agent']),
    original_planned_for: nullableText(row, 'original_planned_for'),
    planned_for: nullableText(row, 'planned_for'),
    local_time: nullableText(row, 'local_time'),
    status: pick(row, 'status', ['open', 'done']),
    completed_at: nullableText(row, 'completed_at'),
    completion_known: integer(row, 'completion_known') === 1,
    related_record_id: nullableText(row, 'related_record_id'),
    revision: integer(row, 'revision'),
    created_at: text(row, 'created_at'),
    updated_at: text(row, 'updated_at'),
    task_changes: changes,
  };
}

function toBackupRecord(row: Row): BackupRecord {
  return {
    id: text(row, 'id'),
    goal_id: nullableText(row, 'goal_id'),
    text: text(row, 'text'),
    occurred_on: text(row, 'occurred_on'),
    task_id: nullableText(row, 'task_id'),
    revision: integer(row, 'revision'),
    created_at: text(row, 'created_at'),
  };
}

function toBackupReview(row: Row): BackupReview {
  return {
    id: text(row, 'id'),
    period: pick(row, 'period', ['week', 'month']),
    start: text(row, 'start'),
    timezone: text(row, 'timezone'),
    revision: integer(row, 'revision'),
    draft: nullableText(row, 'draft'),
    final_text: nullableText(row, 'final_text'),
    created_at: text(row, 'created_at'),
    updated_at: text(row, 'updated_at'),
  };
}

function toBackupWorkOrder(row: Row): BackupWorkOrder {
  return {
    id: text(row, 'id'),
    task_id: text(row, 'task_id'),
    plan_version: integer(row, 'plan_version'),
    status: pick(row, 'status', ORDER_STATUSES),
    scheduled_at: nullableText(row, 'scheduled_at'),
    timezone: nullableText(row, 'timezone'),
    created_at: text(row, 'created_at'),
    updated_at: text(row, 'updated_at'),
  };
}

function toImportBatch(row: Row): ImportBatch {
  return {
    id: text(row, 'id'),
    revision: integer(row, 'revision'),
    fingerprint: text(row, 'fingerprint'),
    payload: text(row, 'payload'),
    status: pick(row, 'status', ['previewed', 'applied']),
    result: nullableText(row, 'result'),
  };
}

const TASK_SELECT = `SELECT t.*, w.id AS work_order_id, w.status AS order_status, w.scheduled_at AS order_scheduled_at
  FROM tasks t LEFT JOIN work_orders w ON w.task_id = t.id`;

/** 项目筛选：ID、或用保留值表示「日常」（无项目）。 */
function goalClause(goalId: string | undefined, column: string, where: string[], params: SqlValue[]): void {
  if (goalId === undefined) return;
  if (goalId === DAILY_GOAL) {
    where.push(`${column} IS NULL`);
  } else {
    where.push(`${column} = ?`);
    params.push(goalId);
  }
}

function page<T>(rows: Row[], limit: number, map: (row: Row) => T): Page<T> {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return {
    items: items.map(map),
    next_cursor: rows.length > limit && last !== undefined ? encodeCursor(integer(last, 'seq')) : null,
  };
}

function cursorSeq(cursor: string | undefined): number {
  const seq = decodeCursor(cursor);
  if (seq < 0) throw invalid('cursor 无效或已过期。', 'invalid_cursor');
  return seq;
}

export class Journal {
  readonly store: Store;
  private readonly clock: () => Date;

  constructor(store: Store, clock: () => Date) {
    this.store = store;
    this.clock = clock;
  }

  now(): string {
    return this.clock().toISOString();
  }

  // ---------- 项目 ----------

  listGoals(cursor: string | undefined, limit: number): Page<Goal> {
    const rows = this.store.all('SELECT * FROM goals WHERE seq > ? ORDER BY seq LIMIT ?', cursorSeq(cursor), limit + 1);
    return page(rows, limit, toGoal);
  }

  getGoal(id: string): Goal {
    const row = this.store.get('SELECT * FROM goals WHERE id = ?', id);
    if (row === undefined) throw notFound('这个项目');
    return toGoal(row);
  }

  createGoal(name: string, color: string | undefined): Goal {
    return this.store.tx(() => {
      const count = integer(this.store.get('SELECT COUNT(*) AS n FROM goals') ?? { n: 0 }, 'n');
      const id = newId('g');
      const now = this.now();
      this.store.run('INSERT INTO goals (id, name, color, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        id, name, color ?? GOAL_COLORS[count % GOAL_COLORS.length] ?? '#2d50b5', now, now);
      return this.getGoal(id);
    });
  }

  editGoal(id: string, patch: { expectedRevision: number; name?: string; color?: string; archived?: boolean }): Goal {
    return this.store.tx(() => {
      const goal = this.getGoal(id);
      if (goal.revision !== patch.expectedRevision) throw conflict('version_conflict', '项目已被修改，请刷新后再试。');
      const next = { ...goal, ...(patch.name === undefined ? {} : { name: patch.name }),
        ...(patch.color === undefined ? {} : { color: patch.color }),
        ...(patch.archived === undefined ? {} : { archived: patch.archived }) };
      this.store.run('UPDATE goals SET name = ?, color = ?, archived = ?, revision = revision + 1, updated_at = ? WHERE id = ?',
        next.name, next.color, next.archived ? 1 : 0, this.now(), id);
      return this.getGoal(id);
    });
  }

  private requireActiveGoal(goalId: string | null): void {
    if (goalId === null) return;
    const row = this.store.get('SELECT archived FROM goals WHERE id = ?', goalId);
    if (row === undefined) throw invalid('所选项目不存在。', 'goal_not_found');
    if (integer(row, 'archived') === 1) throw invalid('所选项目已归档，请改选其他项目或日常。', 'goal_archived');
  }

  // ---------- 任务 ----------

  getTask(id: string): Task {
    const row = this.store.get(`${TASK_SELECT} WHERE t.id = ?`, id);
    if (row === undefined) throw notFound('这项任务');
    return toTask(row);
  }

  listTasks(filter: TaskFilter): Page<Task> {
    if (filter.unscheduled === true && filter.plannedBefore !== undefined) {
      throw invalid('待安排任务没有计划日，不能与 planned_before 同时使用。');
    }
    const where = ['t.seq > ?'];
    const params: SqlValue[] = [cursorSeq(filter.cursor)];
    if (filter.unscheduled !== undefined) where.push(filter.unscheduled ? 't.planned_for IS NULL' : 't.planned_for IS NOT NULL');
    if (filter.executor !== undefined) { where.push('t.executor = ?'); params.push(filter.executor); }
    if (filter.status !== undefined) { where.push('t.status = ?'); params.push(filter.status); }
    if (filter.plannedBefore !== undefined) { where.push('t.planned_for < ?'); params.push(filter.plannedBefore); }
    goalClause(filter.goalId, 't.goal_id', where, params);
    const rows = this.store.all(`${TASK_SELECT} WHERE ${where.join(' AND ')} ORDER BY t.seq LIMIT ?`, ...params, filter.limit + 1);
    return page(rows, filter.limit, toTask);
  }

  createTask(input: CreateTaskInput): Task {
    if (input.localTime !== null && input.plannedFor === null) throw invalid('没有计划日的任务不能设置钟点。');
    if (input.executor === 'agent' && input.localTime !== null) {
      throw invalid('智能体任务的开工时刻在批准排期时设置，不使用 local_time。');
    }
    return this.store.tx(() => {
      this.requireActiveGoal(input.goalId);
      const id = newId('tsk');
      const now = this.now();
      this.store.run(`INSERT INTO tasks (id, title, goal_id, executor, original_planned_for, planned_for, local_time, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, input.title, input.goalId, input.executor, input.plannedFor, input.plannedFor,
      input.localTime, now, now);
      if (input.executor === 'agent') {
        this.store.run('INSERT INTO work_orders (id, task_id, created_at, updated_at) VALUES (?, ?, ?, ?)', newId('wo'), id, now, now);
      }
      const task = this.getTask(id);
      this.logChange(task, 'create', null);
      return task;
    });
  }

  editTask(id: string, patch: TaskPatch): Task {
    return this.store.tx(() => {
      const task = this.getTask(id);
      if (task.executor !== 'me') {
        throw conflict('agent_task_requires_work_order', '智能体任务的日期与开工时间通过工作单排期修改。');
      }
      if (task.revision !== patch.expectedRevision) throw conflict('version_conflict', '这项任务已在别处修改，请刷新后再试。');
      if (patch.goalId !== undefined && patch.goalId !== task.goal_id) this.requireActiveGoal(patch.goalId);
      const plannedFor = patch.plannedFor === undefined ? task.planned_for : patch.plannedFor;
      let localTime = patch.localTime === undefined ? task.local_time : patch.localTime;
      if (plannedFor === null) {
        if (patch.localTime !== undefined && patch.localTime !== null) throw invalid('放回待安排时不能保留钟点。');
        localTime = null;
      }
      const next: Task = {
        ...task,
        title: patch.title ?? task.title,
        goal_id: patch.goalId === undefined ? task.goal_id : patch.goalId,
        planned_for: plannedFor,
        local_time: localTime,
        original_planned_for: task.original_planned_for ?? plannedFor,
      };
      const changed = (['title', 'goal_id', 'planned_for', 'local_time'] as const).some(key => next[key] !== task[key]);
      if (!changed) return task;
      this.store.run(`UPDATE tasks SET title = ?, goal_id = ?, planned_for = ?, local_time = ?, original_planned_for = ?,
        revision = revision + 1, updated_at = ? WHERE id = ?`, next.title, next.goal_id, next.planned_for, next.local_time,
      next.original_planned_for, this.now(), id);
      const saved = this.getTask(id);
      this.logChange(saved, 'edit', task);
      return saved;
    });
  }

  /** 个人任务的完成与重新打开。智能体任务只能通过验收成果完成。 */
  decideTask(id: string, expectedRevision: number, decision: 'complete' | 'reopen'): Task {
    return this.store.tx(() => {
      const task = this.getTask(id);
      if (task.executor !== 'me') {
        throw conflict('requires_delivery_review', '智能体任务不能直接勾选，需要在成果交付后由你验收。');
      }
      if (task.revision !== expectedRevision) throw conflict('version_conflict', '这项任务已在别处修改，请刷新后再试。');
      const target = decision === 'complete' ? 'done' : 'open';
      if (task.status === target) {
        throw conflict('invalid_transition', decision === 'complete' ? '这项任务已经完成。' : '这项任务尚未完成。');
      }
      this.store.run('UPDATE tasks SET status = ?, completed_at = ?, completion_known = 1, revision = revision + 1, updated_at = ? WHERE id = ?',
        target, decision === 'complete' ? this.now() : null, this.now(), id);
      const saved = this.getTask(id);
      this.logChange(saved, decision, task);
      return saved;
    });
  }

  private logChange(task: Task, kind: 'create' | 'edit' | 'complete' | 'reopen' | 'import', before: Task | null): void {
    this.store.run('INSERT INTO task_changes (task_id, revision, kind, before_json, after_json, actor, at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      task.id, task.revision, kind, before === null ? null : JSON.stringify(before), JSON.stringify(task), 'owner', this.now());
  }

  // ---------- 日程投影 ----------

  readAgenda(query: AgendaQuery): Agenda {
    const days = daysBetween(query.from, query.until);
    if (days < 1 || days > MAX_AGENDA_DAYS) throw invalid(`日期区间须为 1 到 ${MAX_AGENDA_DAYS} 天（含首日不含末日）。`);
    const where = ['t.planned_for >= ?', 't.planned_for < ?'];
    const params: SqlValue[] = [query.from, query.until];
    if (query.executor !== undefined) { where.push('t.executor = ?'); params.push(query.executor); }
    goalClause(query.goalId, 't.goal_id', where, params);
    const rows = this.store.all(`${TASK_SELECT} WHERE ${where.join(' AND ')}`, ...params);
    const tasks: AgendaTask[] = rows.map(row => {
      const scheduledAt = nullableText(row, 'order_scheduled_at');
      const orderStatus = nullableText(row, 'order_status');
      return {
        task: toTask(row),
        order_status: orderStatus === null ? null : pick(row, 'order_status', ORDER_STATUSES),
        local_start: scheduledAt === null ? null : localTimeOf(new Date(scheduledAt), query.timeZone),
        seq: integer(row, 'seq'),
      };
    }).sort((a, b) => {
      const at = a.task.local_time ?? a.local_start, bt = b.task.local_time ?? b.local_start;
      return (a.task.planned_for ?? '').localeCompare(b.task.planned_for ?? '')
        || (at === null ? 1 : 0) - (bt === null ? 1 : 0)
        || (at ?? '').localeCompare(bt ?? '')
        || a.seq - b.seq;
    }).map(row => ({ task: row.task, order_status: row.order_status, local_start: row.local_start }));
    const recordWhere = ['occurred_on >= ?', 'occurred_on < ?'];
    const recordParams: SqlValue[] = [query.from, query.until];
    goalClause(query.goalId, 'goal_id', recordWhere, recordParams);
    const records = this.store.all(`SELECT * FROM records WHERE ${recordWhere.join(' AND ')} ORDER BY occurred_on, seq`, ...recordParams)
      .map(toRecord);
    return { tasks, records };
  }

  // ---------- 手记 ----------

  createRecord(input: { goalId: string | null; text: string; occurredOn: string }): JournalRecord {
    return this.store.tx(() => {
      this.requireActiveGoal(input.goalId);
      const id = newId('rec');
      this.store.run('INSERT INTO records (id, goal_id, text, occurred_on, created_at) VALUES (?, ?, ?, ?, ?)',
        id, input.goalId, input.text, input.occurredOn, this.now());
      return this.getRecord(id);
    });
  }

  getRecord(id: string): JournalRecord {
    const row = this.store.get('SELECT * FROM records WHERE id = ?', id);
    if (row === undefined) throw notFound('这条手记');
    return toRecord(row);
  }

  listRecords(filter: RecordFilter): Page<JournalRecord> {
    const where = ['seq > ?'];
    const params: SqlValue[] = [cursorSeq(filter.cursor)];
    goalClause(filter.goalId, 'goal_id', where, params);
    if (filter.from !== undefined) { where.push('occurred_on >= ?'); params.push(filter.from); }
    if (filter.until !== undefined) { where.push('occurred_on < ?'); params.push(filter.until); }
    const rows = this.store.all(`SELECT * FROM records WHERE ${where.join(' AND ')} ORDER BY seq LIMIT ?`, ...params, filter.limit + 1);
    return page(rows, filter.limit, toRecord);
  }

  // ---------- 工作单（M0 只有草案；排期与执行在 M1） ----------

  getWorkOrder(id: string): WorkOrder {
    const row = this.store.get('SELECT w.*, t.revision AS task_revision FROM work_orders w JOIN tasks t ON t.id = w.task_id WHERE w.id = ?', id);
    if (row === undefined) throw notFound('这张工作单');
    return {
      id: text(row, 'id'),
      task_id: text(row, 'task_id'),
      plan_version: integer(row, 'plan_version'),
      status: pick(row, 'status', ORDER_STATUSES),
      scheduled_at: nullableText(row, 'scheduled_at'),
      timezone: nullableText(row, 'timezone'),
      task_revision: integer(row, 'task_revision'),
      policy: null,
      delivery: null,
      activity: [],
    };
  }

  // ---------- 备份与导入 ----------

  /** 本机服务同一事件循环内同步读取；导出不包含会话、凭据、幂等回执或导入批次。 */
  exportBackup(): JournalBackup {
    const tasks = this.store.all('SELECT * FROM tasks ORDER BY seq').map(row => {
      const changes = this.store.all('SELECT * FROM task_changes WHERE task_id = ? ORDER BY seq', text(row, 'id')).map(toBackupTaskChange);
      return toBackupTask(row, changes);
    });
    return {
      format: 'journal-backup-v1',
      schema_version: 1,
      exported_at: this.now(),
      goals: this.store.all('SELECT * FROM goals ORDER BY seq').map(toBackupGoal),
      tasks,
      records: this.store.all('SELECT * FROM records ORDER BY seq').map(toBackupRecord),
      reviews: this.store.all('SELECT * FROM reviews ORDER BY seq').map(toBackupReview),
      work_orders: this.store.all('SELECT * FROM work_orders ORDER BY seq').map(toBackupWorkOrder),
    };
  }

  private goalExists(id: string): boolean {
    return this.store.get('SELECT id FROM goals WHERE id = ?', id) !== undefined;
  }

  private taskExists(id: string): boolean {
    return this.store.get('SELECT id FROM tasks WHERE id = ?', id) !== undefined;
  }

  private recordExists(id: string): boolean {
    return this.store.get('SELECT id FROM records WHERE id = ?', id) !== undefined;
  }

  private reviewExists(id: string): boolean {
    return this.store.get('SELECT id FROM reviews WHERE id = ?', id) !== undefined;
  }

  private workOrderExists(id: string): boolean {
    return this.store.get('SELECT id FROM work_orders WHERE id = ?', id) !== undefined;
  }

  private reviewKeyOwner(period: ReviewPeriod, start: string, timeZone: string): string | null {
    const row = this.store.get('SELECT id FROM reviews WHERE period = ? AND start = ? AND timezone = ?', period, start, timeZone);
    return row === undefined ? null : text(row, 'id');
  }

  private analyzeBackup(backup: JournalBackup): { warnings: string[]; conflictingRefs: string[]; candidateRefs: string[] } {
    const warnings: string[] = [];
    const addWarning = (message: string): void => {
      if (!warnings.includes(message)) warnings.push(message);
    };
    const candidates = candidateRefs(backup);
    const conflicts = new Set<string>();
    for (const goal of backup.goals) {
      if (this.goalExists(goal.id)) conflicts.add(importRef('goal', goal.id));
    }
    for (const task of backup.tasks) {
      if (this.taskExists(task.id)) conflicts.add(importRef('task', task.id));
    }
    for (const record of backup.records) {
      if (this.recordExists(record.id)) conflicts.add(importRef('record', record.id));
    }
    for (const review of backup.reviews) {
      if (this.reviewExists(review.id) || this.reviewKeyOwner(review.period, review.start, review.timezone) !== null) {
        conflicts.add(importRef('review', review.id));
      }
    }

    const backupGoalIds = new Set(backup.goals.map(goal => goal.id));
    const backupTaskIds = new Set(backup.tasks.map(task => task.id));
    const backupRecordIds = new Set(backup.records.map(record => record.id));
    for (const task of backup.tasks) {
      if (task.goal_id !== null && !backupGoalIds.has(task.goal_id) && !this.goalExists(task.goal_id)) {
        addWarning(`任务「${task.title}」引用的项目不存在，导入时将归入日常。`);
      }
      if (task.related_record_id !== null && !backupRecordIds.has(task.related_record_id) && !this.recordExists(task.related_record_id)) {
        addWarning(`任务「${task.title}」引用的来源手记不存在，导入时将省略该关联。`);
      }
      if (task.task_changes.length === 0) {
        addWarning(`任务「${task.title}」缺少变更历史，导入时只保留当前状态。`);
      }
      if (task.status === 'done' && !task.completion_known) {
        addWarning(`任务「${task.title}」的完成时间未知，周期统计不会伪填完成日期。`);
      }
      if (task.status === 'done' && task.completion_known && !task.task_changes.some(change => change.kind === 'complete')) {
        addWarning(`任务「${task.title}」缺少完成决定历史，周期统计可能偏低。`);
      }
    }
    for (const record of backup.records) {
      if (record.goal_id !== null && !backupGoalIds.has(record.goal_id) && !this.goalExists(record.goal_id)) {
        addWarning(`手记 ${record.id} 引用的项目不存在，导入时将归入日常。`);
      }
      if (record.task_id !== null && !backupTaskIds.has(record.task_id) && !this.taskExists(record.task_id)) {
        addWarning(`手记 ${record.id} 引用的任务不存在，导入时将省略该关联。`);
      }
    }
    return {
      warnings,
      conflictingRefs: candidates.filter(ref => conflicts.has(ref)),
      candidateRefs: candidates,
    };
  }

  /** 只保存待应用批次，不触碰领域表；HTTP 幂等键保证同一份重试不产生第二个批次。 */
  previewImport(input: unknown): ImportPreview {
    const backup = parseJournalBackup(input);
    return this.store.tx(() => {
      const analysis = this.analyzeBackup(backup);
      const id = newId('imp');
      const now = this.now();
      const fingerprint = backupFingerprint(backup);
      const serverTimeZone: unknown = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const timeZone = typeof serverTimeZone === 'string' && serverTimeZone !== '' ? serverTimeZone : 'UTC';
      this.store.run(`INSERT INTO import_batches (id, format, fingerprint, timezone, payload, status, created_at)
        VALUES (?, ?, ?, ?, ?, 'previewed', ?)`, id, backup.format, fingerprint, timeZone, JSON.stringify(backup), now);
      return {
        id,
        revision: 1,
        fingerprint,
        counts: {
          goals: backup.goals.length,
          tasks: backup.tasks.length,
          records: backup.records.length,
          reviews: backup.reviews.length,
        },
        warnings: analysis.warnings,
        conflicting_refs: analysis.conflictingRefs,
        candidate_refs: analysis.candidateRefs,
      };
    });
  }

  private importBatch(id: string): ImportBatch {
    const row = this.store.get('SELECT id, revision, fingerprint, payload, status, result FROM import_batches WHERE id = ?', id);
    if (row === undefined) throw notFound('这个导入批次');
    return toImportBatch(row);
  }

  /** 应用是单个事务；批次已应用时返回原回执，不能用新幂等键把同批数据再写一遍。 */
  applyImport(id: string, input: ApplyImportInput): ImportReceipt {
    return this.store.tx(() => {
      const batch = this.importBatch(id);
      if (batch.fingerprint !== input.fingerprint) {
        throw conflict('fingerprint_mismatch', '导入文件与预览内容不一致，请重新预览。');
      }
      const parsedPayload: unknown = JSON.parse(batch.payload);
      const backup = parseJournalBackup(parsedPayload);
      const candidates = candidateRefs(backup);
      const candidateSet = new Set(candidates);
      const unknownRefs = input.selectedRefs.filter(ref => !candidateSet.has(ref));
      if (unknownRefs.length > 0) throw invalid(`导入选项不存在：${unknownRefs.join('、')}。`, 'unknown_import_ref');
      if (batch.status === 'applied') {
        const parsedResult: unknown = batch.result === null ? null : JSON.parse(batch.result);
        const receipt = parseImportReceipt(parsedResult);
        if (receipt !== null) return receipt;
        throw conflict('import_already_applied', '这个导入批次已经应用。');
      }
      if (batch.revision !== input.expectedRevision) {
        throw conflict('version_conflict', '导入批次已被修改，请重新预览后再试。');
      }
      const receipt = this.writeImport(batch.id, backup, new Set(input.selectedRefs));
      this.store.run("UPDATE import_batches SET status = 'applied', revision = revision + 1, result = ?, applied_at = ? WHERE id = ?",
        JSON.stringify(receipt), this.now(), id);
      return receipt;
    });
  }

  private logImportRef(batchId: string, format: string, type: ImportEntityType, id: string): void {
    this.store.run('INSERT INTO import_refs (source_namespace, entity_type, old_id, new_id, batch_id) VALUES (?, ?, ?, ?, ?)',
      format, type, id, id, batchId);
  }

  /** 只写入选中的顶层实体；工作单和任务历史作为任务的一部分随任务写入。 */
  private writeImport(batchId: string, backup: JournalBackup, selectedRefs: Set<string>): ImportReceipt {
    const warnings = [...this.analyzeBackup(backup).warnings];
    const addWarning = (message: string): void => {
      if (!warnings.includes(message)) warnings.push(message);
    };
    const isSelected = (type: ImportEntityType, id: string): boolean => selectedRefs.has(importRef(type, id));
    const ordersByTask = new Map<string, BackupWorkOrder>();
    for (const order of backup.work_orders) ordersByTask.set(order.task_id, order);
    const backupGoalIds = new Set(backup.goals.map(goal => goal.id));
    const backupTaskIds = new Set(backup.tasks.map(task => task.id));
    const backupRecordIds = new Set(backup.records.map(record => record.id));
    const recordAvailable = (id: string): boolean => this.recordExists(id) || (backupRecordIds.has(id) && isSelected('record', id));
    let created = 0;
    let skipped = 0;

    for (const goal of backup.goals) {
      if (!isSelected('goal', goal.id) || this.goalExists(goal.id)) {
        skipped++;
        continue;
      }
      this.store.run('INSERT INTO goals (id, name, color, archived, revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        goal.id, goal.name, goal.color, goal.archived ? 1 : 0, goal.revision, goal.created_at, goal.updated_at);
      this.logImportRef(batchId, backup.format, 'goal', goal.id);
      created++;
    }

    for (const task of backup.tasks) {
      const order = ordersByTask.get(task.id);
      const workOrderId = task.executor === 'agent' && order !== undefined ? order.id : null;
      if (!isSelected('task', task.id) || this.taskExists(task.id)) {
        skipped++;
        continue;
      }
      if (task.executor === 'agent') {
        if (order === undefined) throw invalid(`备份文件中的智能体任务 ${task.id} 缺少工作单。`, 'invalid_backup');
        if (this.workOrderExists(order.id)) {
          addWarning(`智能体任务「${task.title}」的工作单 ID 已存在，整条任务已跳过。`);
          skipped++;
          continue;
        }
      }
      let goalId = task.goal_id;
      if (goalId !== null && !this.goalExists(goalId)) {
        if (backupGoalIds.has(goalId)) addWarning(`任务「${task.title}」的项目未随备份导入，已归入日常。`);
        goalId = null;
      }
      let relatedRecordId = task.related_record_id;
      if (relatedRecordId !== null && !recordAvailable(relatedRecordId)) {
        if (backupRecordIds.has(relatedRecordId)) addWarning(`任务「${task.title}」的来源手记未随备份导入，已省略该关联。`);
        relatedRecordId = null;
      }
      this.store.run(`INSERT INTO tasks (id, title, goal_id, executor, original_planned_for, planned_for, local_time, status,
        completed_at, completion_known, related_record_id, revision, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      task.id, task.title, goalId, task.executor, task.original_planned_for, task.planned_for, task.local_time, task.status,
      task.completed_at, task.completion_known ? 1 : 0, relatedRecordId, task.revision, task.created_at, task.updated_at);
      if (task.task_changes.length === 0) {
        const after: Task = {
          id: task.id,
          title: task.title,
          goal_id: goalId,
          executor: task.executor,
          planned_for: task.planned_for,
          local_time: task.local_time,
          original_planned_for: task.original_planned_for,
          completed_at: task.completed_at,
          status: task.status,
          revision: task.revision,
          work_order_id: workOrderId,
          related_record_id: relatedRecordId,
        };
        this.store.run('INSERT INTO task_changes (task_id, revision, kind, before_json, after_json, actor, at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          task.id, task.revision, 'import', null, JSON.stringify(after), 'import', this.now());
      } else {
        for (const change of task.task_changes) {
          this.store.run('INSERT INTO task_changes (task_id, revision, kind, before_json, after_json, actor, at) VALUES (?, ?, ?, ?, ?, ?, ?)',
            task.id, change.revision, change.kind, change.before_json, change.after_json, change.actor, change.at);
        }
      }
      if (task.executor === 'agent' && order !== undefined) {
        this.store.run(`INSERT INTO work_orders (id, task_id, plan_version, status, scheduled_at, timezone, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, order.id, order.task_id, order.plan_version, order.status, order.scheduled_at,
        order.timezone, order.created_at, order.updated_at);
      }
      this.logImportRef(batchId, backup.format, 'task', task.id);
      created++;
    }

    for (const record of backup.records) {
      if (!isSelected('record', record.id) || this.recordExists(record.id)) {
        skipped++;
        continue;
      }
      let goalId = record.goal_id;
      if (goalId !== null && !this.goalExists(goalId)) {
        if (backupGoalIds.has(goalId)) addWarning(`手记 ${record.id} 的项目未随备份导入，已归入日常。`);
        goalId = null;
      }
      let taskId = record.task_id;
      if (taskId !== null && !this.taskExists(taskId)) {
        if (backupTaskIds.has(taskId)) addWarning(`手记 ${record.id} 关联的任务未随备份导入，已省略该关联。`);
        taskId = null;
      }
      this.store.run('INSERT INTO records (id, goal_id, text, occurred_on, task_id, revision, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        record.id, goalId, record.text, record.occurred_on, taskId, record.revision, record.created_at);
      this.logImportRef(batchId, backup.format, 'record', record.id);
      created++;
    }

    for (const review of backup.reviews) {
      const keyOwner = this.reviewKeyOwner(review.period, review.start, review.timezone);
      const alreadyExists = this.reviewExists(review.id);
      if (!isSelected('review', review.id) || alreadyExists || keyOwner !== null) {
        if (isSelected('review', review.id) && !alreadyExists && keyOwner !== null) {
          addWarning(`回顾 ${review.period} ${review.start} 已存在，备份中的 ${review.id} 已跳过。`);
        }
        skipped++;
        continue;
      }
      this.store.run('INSERT INTO reviews (id, period, start, timezone, revision, draft, final_text, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        review.id, review.period, review.start, review.timezone, review.revision, review.draft, review.final_text, review.created_at, review.updated_at);
      this.logImportRef(batchId, backup.format, 'review', review.id);
      created++;
    }

    return { batch_id: batchId, created, skipped, warnings };
  }

  // ---------- 周期回顾 ----------

  private reviewRow(where: string, ...params: SqlValue[]): Row | undefined {
    return this.store.get(`SELECT * FROM reviews WHERE ${where}`, ...params);
  }

  private toReview(row: Row): Review {
    const period = pick(row, 'period', ['week', 'month']);
    const start = text(row, 'start');
    const timeZone = text(row, 'timezone');
    const end = periodEnd(period, start);
    const periodStart = startOfLocalDay(start, timeZone).toISOString();
    const periodFinish = startOfLocalDay(end, timeZone).toISOString();
    const originalIds = this.store.all('SELECT id FROM tasks WHERE original_planned_for >= ? AND original_planned_for < ? ORDER BY seq', start, end)
      .map(r => text(r, 'id'));
    const decisions: Decision[] = this.store.all(
      "SELECT task_id, kind, at FROM task_changes WHERE kind IN ('complete', 'reopen') ORDER BY seq",
    ).map(r => ({ taskId: text(r, 'task_id'), kind: pick(r, 'kind', ['complete', 'reopen']), at: text(r, 'at') }));
    const stats = periodStats({ originalTaskIds: originalIds, decisions, periodStart, periodEnd: periodFinish, now: this.now() });
    const recordIds = this.store.all('SELECT id FROM records WHERE occurred_on >= ? AND occurred_on < ? ORDER BY seq', start, end)
      .map(r => text(r, 'id'));
    return {
      id: text(row, 'id'),
      period,
      start,
      timezone: timeZone,
      revision: integer(row, 'revision'),
      original_count: stats.originalCount,
      done_by_period_end: stats.doneByPeriodEnd,
      completed_in_period: stats.completedInPeriod.length,
      draft: nullableText(row, 'draft'),
      final_text: nullableText(row, 'final_text'),
      source_ids: [...new Set([...originalIds, ...stats.completedInPeriod, ...recordIds])],
    };
  }

  private requirePeriod(period: ReviewPeriod, start: string): void {
    if (!isPeriodStart(period, start)) throw invalid(period === 'week' ? '周回顾须从周一开始。' : '月回顾须从当月 1 日开始。', 'invalid_period_start');
  }

  findPeriodReview(period: ReviewPeriod, start: string, timeZone: string): Review {
    this.requirePeriod(period, start);
    const row = this.reviewRow('period = ? AND start = ? AND timezone = ?', period, start, timeZone);
    if (row === undefined) throw notFound('这个周期的回顾');
    return this.toReview(row);
  }

  getReview(id: string): Review {
    const row = this.reviewRow('id = ?', id);
    if (row === undefined) throw notFound('这份回顾');
    return this.toReview(row);
  }

  /** 每个周期只有一份回顾；已有时原样返回。M0 未接模型，草稿模式明确拒绝而不是伪造内容。 */
  draftReview(period: ReviewPeriod, start: string, timeZone: string, mode: 'manual' | 'draft'): { review: Review; created: boolean } {
    this.requirePeriod(period, start);
    if (mode === 'draft') throw conflict('model_not_configured', '尚未配置模型连接，可以先手写回顾。');
    return this.store.tx(() => {
      const existing = this.reviewRow('period = ? AND start = ? AND timezone = ?', period, start, timeZone);
      if (existing !== undefined) return { review: this.toReview(existing), created: false };
      const id = newId('rev');
      const now = this.now();
      this.store.run('INSERT INTO reviews (id, period, start, timezone, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        id, period, start, timeZone, now, now);
      return { review: this.getReview(id), created: true };
    });
  }

  finalizeReview(id: string, expectedRevision: number, finalText: string): Review {
    return this.store.tx(() => {
      const review = this.getReview(id);
      if (review.revision !== expectedRevision) throw conflict('version_conflict', '回顾已在别处修改，请刷新后再试。');
      this.store.run('UPDATE reviews SET final_text = ?, revision = revision + 1, updated_at = ? WHERE id = ?', finalText, this.now(), id);
      return this.getReview(id);
    });
  }
}
