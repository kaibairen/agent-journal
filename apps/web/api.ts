// 本机 API 封装：JSON 校验、CSRF、幂等键与错误信封。
import type {
  Agenda, AgendaTask, ErrorEnvelope, Executor, Goal, JournalRecord, Page, Review, ReviewPeriod, Session, Task, TaskStatus, WorkOrderStatus,
} from '../../packages/shared/src/contracts.ts';

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;

  constructor(status: number, code: string, message: string, retryable: boolean) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

export function isVersionConflict(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'version_conflict';
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function stringField(object: Record<string, unknown>, key: string): string | null {
  const value = object[key];
  return typeof value === 'string' ? value : null;
}

function nullableStringField(object: Record<string, unknown>, key: string): string | null | undefined {
  const value = object[key];
  if (value === null || typeof value === 'string') return value;
  return undefined;
}

function boolField(object: Record<string, unknown>, key: string): boolean | null {
  const value = object[key];
  return typeof value === 'boolean' ? value : null;
}

function intField(object: Record<string, unknown>, key: string): number | null {
  const value = object[key];
  return typeof value === 'number' && Number.isInteger(value) ? value : null;
}

function executorOf(value: unknown): Executor | null {
  return value === 'me' || value === 'agent' ? value : null;
}

function taskStatusOf(value: unknown): TaskStatus | null {
  return value === 'open' || value === 'done' ? value : null;
}

function orderStatusOf(value: unknown): WorkOrderStatus | null {
  switch (value) {
    case 'draft':
    case 'scheduled':
    case 'running':
    case 'awaiting_review':
    case 'accepted':
    case 'rejected':
    case 'blocked':
    case 'failed':
      return value;
    default:
      return null;
  }
}

function reviewPeriodOf(value: unknown): ReviewPeriod | null {
  return value === 'week' || value === 'month' ? value : null;
}

function parseGoal(value: unknown): Goal | null {
  if (!isObject(value)) return null;
  const id = stringField(value, 'id');
  const name = stringField(value, 'name');
  const color = stringField(value, 'color');
  const archived = boolField(value, 'archived');
  const revision = intField(value, 'revision');
  if (id === null || name === null || color === null || archived === null || revision === null) return null;
  return { id, name, color, archived, revision };
}

function parseTask(value: unknown): Task | null {
  if (!isObject(value)) return null;
  const id = stringField(value, 'id');
  const title = stringField(value, 'title');
  const goalId = nullableStringField(value, 'goal_id');
  const executor = executorOf(value.executor);
  const plannedFor = nullableStringField(value, 'planned_for');
  const localTime = nullableStringField(value, 'local_time');
  const originalPlannedFor = nullableStringField(value, 'original_planned_for');
  const completedAt = nullableStringField(value, 'completed_at');
  const status = taskStatusOf(value.status);
  const revision = intField(value, 'revision');
  const workOrderId = nullableStringField(value, 'work_order_id');
  const relatedRecordId = nullableStringField(value, 'related_record_id');
  if (id === null || title === null || goalId === undefined || executor === null || plannedFor === undefined ||
    localTime === undefined || originalPlannedFor === undefined || completedAt === undefined || status === null ||
    revision === null || workOrderId === undefined || relatedRecordId === undefined) return null;
  return {
    id, title, goal_id: goalId, executor, planned_for: plannedFor, local_time: localTime,
    original_planned_for: originalPlannedFor, completed_at: completedAt, status, revision,
    work_order_id: workOrderId, related_record_id: relatedRecordId,
  };
}

function parseRecord(value: unknown): JournalRecord | null {
  if (!isObject(value)) return null;
  const id = stringField(value, 'id');
  const goalId = nullableStringField(value, 'goal_id');
  const text = stringField(value, 'text');
  const occurredOn = stringField(value, 'occurred_on');
  const createdAt = stringField(value, 'created_at');
  const taskId = nullableStringField(value, 'task_id');
  const revision = intField(value, 'revision');
  if (id === null || goalId === undefined || text === null || occurredOn === null || createdAt === null ||
    taskId === undefined || revision === null) return null;
  return { id, goal_id: goalId, text, occurred_on: occurredOn, created_at: createdAt, task_id: taskId, revision };
}

function parseAgendaTask(value: unknown): AgendaTask | null {
  if (!isObject(value)) return null;
  const task = parseTask(value.task);
  const rawStatus = value.order_status;
  let orderStatus: WorkOrderStatus | null;
  if (rawStatus === null) orderStatus = null;
  else {
    const parsedStatus = orderStatusOf(rawStatus);
    if (parsedStatus === null) return null;
    orderStatus = parsedStatus;
  }
  const localStart = nullableStringField(value, 'local_start');
  if (task === null || localStart === undefined) return null;
  return { task, order_status: orderStatus, local_start: localStart };
}

function parseAgenda(value: unknown): Agenda | null {
  if (!isObject(value)) return null;
  const rawTasks = value.tasks;
  const rawRecords = value.records;
  if (!isUnknownArray(rawTasks) || !isUnknownArray(rawRecords)) return null;
  const tasks: AgendaTask[] = [];
  for (const item of rawTasks) {
    const parsed = parseAgendaTask(item);
    if (parsed === null) return null;
    tasks.push(parsed);
  }
  const records: JournalRecord[] = [];
  for (const item of rawRecords) {
    const parsed = parseRecord(item);
    if (parsed === null) return null;
    records.push(parsed);
  }
  return { tasks, records };
}

function parsePage<T>(value: unknown, parseItem: (item: unknown) => T | null): Page<T> | null {
  if (!isObject(value)) return null;
  const rawItems = value.items;
  if (!isUnknownArray(rawItems)) return null;
  const items: T[] = [];
  for (const item of rawItems) {
    const parsed = parseItem(item);
    if (parsed === null) return null;
    items.push(parsed);
  }
  const nextCursor = nullableStringField(value, 'next_cursor');
  if (nextCursor === undefined) return null;
  return { items, next_cursor: nextCursor };
}

function parseSession(value: unknown): Session | null {
  if (!isObject(value)) return null;
  const csrfToken = stringField(value, 'csrf_token');
  const today = stringField(value, 'today');
  const now = stringField(value, 'now');
  if (csrfToken === null || today === null || now === null) return null;
  return { csrf_token: csrfToken, today, now };
}

function parseReview(value: unknown): Review | null {
  if (!isObject(value)) return null;
  const id = stringField(value, 'id');
  const period = reviewPeriodOf(value.period);
  const start = stringField(value, 'start');
  const timezone = stringField(value, 'timezone');
  const revision = intField(value, 'revision');
  const originalCount = intField(value, 'original_count');
  const doneByPeriodEnd = intField(value, 'done_by_period_end');
  const completedInPeriod = intField(value, 'completed_in_period');
  const draft = nullableStringField(value, 'draft');
  const finalText = nullableStringField(value, 'final_text');
  const rawSourceIds = value.source_ids;
  if (!isUnknownArray(rawSourceIds)) return null;
  const sourceIds: string[] = [];
  for (const item of rawSourceIds) {
    if (typeof item !== 'string') return null;
    sourceIds.push(item);
  }
  if (id === null || period === null || start === null || timezone === null || revision === null ||
    originalCount === null || doneByPeriodEnd === null || completedInPeriod === null ||
    draft === undefined || finalText === undefined) return null;
  return {
    id, period, start, timezone, revision, original_count: originalCount,
    done_by_period_end: doneByPeriodEnd, completed_in_period: completedInPeriod,
    draft, final_text: finalText, source_ids: sourceIds,
  };
}

function parseAuth(value: unknown): { csrfToken: string } | null {
  if (!isObject(value)) return null;
  const csrfToken = stringField(value, 'csrf_token');
  return csrfToken === null ? null : { csrfToken };
}

function parseError(value: unknown): ErrorEnvelope['error'] | null {
  if (!isObject(value)) return null;
  const error = value.error;
  if (!isObject(error)) return null;
  const code = stringField(error, 'code');
  const message = stringField(error, 'message');
  const retryable = boolField(error, 'retryable');
  if (code === null || message === null || retryable === null) return null;
  return { code, message, retryable };
}

function query(params: Record<string, string | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) search.set(key, value);
  }
  const text = search.toString();
  return text === '' ? '' : `?${text}`;
}

interface RequestOptions {
  body?: JsonObject | undefined;
  idempotencyKey?: string | undefined;
  retry?: boolean | undefined;
}

export interface TaskListFilter {
  unscheduled?: boolean | undefined;
  executor?: Executor | undefined;
  status?: TaskStatus | undefined;
  plannedBefore?: string | undefined;
  goalId?: string | undefined;
}

export interface AgendaFilter {
  executor?: Executor | undefined;
  goalId?: string | undefined;
}

export interface NewTaskInput {
  title: string;
  goalId: string | null;
  executor: Executor;
  plannedFor: string | null;
  localTime: string | null;
}

export interface TaskPatchInput {
  expectedRevision: number;
  title?: string | undefined;
  goalId?: string | null | undefined;
  plannedFor?: string | null | undefined;
  localTime?: string | null | undefined;
}

export class ApiClient {
  private csrfToken = '';

  setCsrf(token: string): void {
    this.csrfToken = token;
  }

  async redeem(token: string): Promise<void> {
    const result = await this.request('POST', '/v1/auth/session', parseAuth, { body: { token }, retry: false });
    this.csrfToken = result.csrfToken;
  }

  async session(): Promise<Session> {
    const session = await this.request('GET', '/v1/session', parseSession, { retry: true });
    this.csrfToken = session.csrf_token;
    return session;
  }

  async listGoals(): Promise<Goal[]> {
    const items: Goal[] = [];
    let cursor: string | null = null;
    for (let round = 0; round < 100; round++) {
      const page: Page<Goal> = await this.request('GET', `/v1/goals${query({ limit: '100', cursor: cursor ?? undefined })}`,
        value => parsePage(value, parseGoal), { retry: true });
      items.push(...page.items);
      cursor = page.next_cursor;
      if (cursor === null) return items;
    }
    return items;
  }

  readAgenda(from: string, until: string, timezone: string, filter: AgendaFilter): Promise<Agenda> {
    return this.request('GET', `/v1/agenda${query({
      from, until, timezone,
      executor: filter.executor,
      goal_id: filter.goalId,
    })}`, parseAgenda, { retry: true });
  }

  async listTasks(filter: TaskListFilter): Promise<Task[]> {
    const items: Task[] = [];
    let cursor: string | null = null;
    for (let round = 0; round < 100; round++) {
      const page: Page<Task> = await this.request('GET', `/v1/tasks${query({
        limit: '100',
        cursor: cursor ?? undefined,
        unscheduled: filter.unscheduled === undefined ? undefined : String(filter.unscheduled),
        executor: filter.executor,
        status: filter.status,
        planned_before: filter.plannedBefore,
        goal_id: filter.goalId,
      })}`, value => parsePage(value, parseTask), { retry: true });
      items.push(...page.items);
      cursor = page.next_cursor;
      if (cursor === null) return items;
    }
    return items;
  }

  createGoal(name: string, idempotencyKey?: string): Promise<Goal> {
    return this.write('POST', '/v1/goals', { name }, parseGoal, idempotencyKey);
  }

  createTask(input: NewTaskInput, idempotencyKey?: string): Promise<Task> {
    return this.write('POST', '/v1/tasks', {
      title: input.title,
      goal_id: input.goalId,
      executor: input.executor,
      planned_for: input.plannedFor,
      local_time: input.localTime,
    }, parseTask, idempotencyKey);
  }

  patchTask(id: string, patch: TaskPatchInput, idempotencyKey?: string): Promise<Task> {
    const body: JsonObject = { expected_revision: patch.expectedRevision };
    if (patch.title !== undefined) body.title = patch.title;
    if (patch.goalId !== undefined) body.goal_id = patch.goalId;
    if (patch.plannedFor !== undefined) body.planned_for = patch.plannedFor;
    if (patch.localTime !== undefined) body.local_time = patch.localTime;
    return this.write('PATCH', `/v1/tasks/${encodeURIComponent(id)}`, body, parseTask, idempotencyKey);
  }

  decideTask(id: string, expectedRevision: number, decision: 'complete' | 'reopen', idempotencyKey?: string): Promise<Task> {
    return this.write('POST', `/v1/tasks/${encodeURIComponent(id)}/decision`, { expected_revision: expectedRevision, decision }, parseTask, idempotencyKey);
  }

  createRecord(goalId: string | null, text: string, occurredOn: string, idempotencyKey?: string): Promise<JournalRecord> {
    return this.write('POST', '/v1/records', { goal_id: goalId, text, occurred_on: occurredOn }, parseRecord, idempotencyKey);
  }

  createReview(period: ReviewPeriod, start: string, timezone: string, idempotencyKey?: string): Promise<Review> {
    return this.write('POST', '/v1/reviews', { period, start, timezone, mode: 'manual' }, parseReview, idempotencyKey);
  }

  getReview(id: string): Promise<Review> {
    return this.request('GET', `/v1/reviews/${encodeURIComponent(id)}`, parseReview, { retry: true });
  }

  patchReview(id: string, expectedRevision: number, finalText: string, idempotencyKey?: string): Promise<Review> {
    return this.write('PATCH', `/v1/reviews/${encodeURIComponent(id)}`, { expected_revision: expectedRevision, final_text: finalText }, parseReview, idempotencyKey);
  }

  private write<T>(
    method: 'POST' | 'PATCH',
    path: string,
    body: JsonObject,
    parse: (value: unknown) => T | null,
    idempotencyKey?: string,
  ): Promise<T> {
    return this.request(method, path, parse, { body, idempotencyKey: idempotencyKey ?? crypto.randomUUID(), retry: true });
  }

  private async request<T>(
    method: 'GET' | 'POST' | 'PATCH',
    path: string,
    parse: (value: unknown) => T | null,
    options: RequestOptions = {},
  ): Promise<T> {
    try {
      return await this.requestOnce(method, path, parse, options);
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 0 || !options.retry) throw error;
      await new Promise<void>(resolve => { setTimeout(resolve, 180); });
      return this.requestOnce(method, path, parse, options);
    }
  }

  private async requestOnce<T>(
    method: 'GET' | 'POST' | 'PATCH',
    path: string,
    parse: (value: unknown) => T | null,
    options: RequestOptions,
  ): Promise<T> {
    const headers: Record<string, string> = {};
    if (options.body !== undefined) headers['content-type'] = 'application/json';
    if (method !== 'GET' && this.csrfToken !== '') headers['x-csrf-token'] = this.csrfToken;
    if (options.idempotencyKey !== undefined) headers['idempotency-key'] = options.idempotencyKey;
    let response: Response;
    try {
      response = await fetch(path, {
        method,
        headers,
        credentials: 'same-origin',
        body: options.body === undefined ? null : JSON.stringify(options.body),
      });
    } catch {
      throw new ApiError(0, 'network', '无法连接本机服务，请确认终端中的服务仍在运行。', true);
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (!response.ok) {
      const envelope = parseError(payload);
      if (envelope !== null) throw new ApiError(response.status, envelope.code, envelope.message, envelope.retryable);
      throw new ApiError(response.status, 'http_error', `请求失败（HTTP ${response.status}）。`, response.status >= 500);
    }
    const parsed = parse(payload);
    if (parsed === null) throw new ApiError(response.status, 'bad_response', '本机服务返回了无法识别的数据。', false);
    return parsed;
  }
}
