// HTTP 层：鉴权、CSRF、幂等、错误契约与路由。
// 业务规则一律在应用层；这里只做边界校验后的转交。
import { createServer } from 'node:http';
import type { Server, ServerResponse } from 'node:http';
import type { IncomingMessage } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { Journal } from '../app/journal.ts';
import { DomainError, invalid } from '../domain/errors.ts';
import { Fields, Query, ensureJson } from './input.ts';
import type { Json, JsonObject } from './input.ts';
import { bodyHash, withReceipt } from './idempotency.ts';
import type { Sessions, OwnerSession } from './sessions.ts';
import { serveStatic } from './static.ts';

const MAX_BODY = 512 * 1024;
const MAX_IMPORT_BODY = 8 * 1024 * 1024;

export interface AppOptions {
  journal: Journal;
  sessions: Sessions;
  clock: () => Date;
  webDir: string;
}

interface Ctx {
  journal: Journal;
  sessions: Sessions;
  id: string;
  query: Query;
  body: unknown;
  session: OwnerSession | null;
  clock: () => Date;
}

type Handler = (ctx: Ctx) => { status: number; response: object };

interface Route {
  method: 'GET' | 'POST' | 'PATCH';
  pattern: string;
  auth: 'owner' | 'public';
  idempotent: boolean;
  handler: Handler;
}

function fields(body: unknown, allowed: readonly string[]): Fields {
  return new Fields(body, allowed);
}

function routes(): Route[] {
  return [
    {
      method: 'POST', pattern: '/v1/auth/session', auth: 'public', idempotent: false,
      handler: ctx => {
        const input = fields(ctx.body, ['token']);
        const token = input.text('token', 200);
        const issued = ctx.sessions.redeem(token);
        if (issued === null) throw new DomainError(401, 'invalid_token', '引导地址无效或已被使用，请重启本地服务获取新地址。');
        return { status: 200, response: { csrf_token: issued.csrfToken, session_token: issued.sessionToken } };
      },
    },
    {
      method: 'GET', pattern: '/v1/session', auth: 'owner', idempotent: false,
      handler: ctx => {
        if (ctx.session === null) throw new DomainError(401, 'unauthorized', '会话无效。');
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
        const now = ctx.clock();
        const pad = (n: number): string => String(n).padStart(2, '0');
        const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
        return { status: 200, response: { csrf_token: ctx.session.csrfToken, today, now: now.toISOString(), server_timezone: tz } };
      },
    },
    {
      method: 'GET', pattern: '/v1/goals', auth: 'owner', idempotent: false,
      handler: ctx => ({ status: 200, response: ctx.journal.listGoals(ctx.query.optional('cursor'), ctx.query.limit()) }),
    },
    {
      method: 'POST', pattern: '/v1/goals', auth: 'owner', idempotent: true,
      handler: ctx => {
        const input = fields(ctx.body, ['name', 'color']);
        return { status: 201, response: ctx.journal.createGoal(input.text('name', 80), input.optionalText('color', 40)) };
      },
    },
    {
      method: 'PATCH', pattern: '/v1/goals/{id}', auth: 'owner', idempotent: true,
      handler: ctx => {
        const input = fields(ctx.body, ['expected_revision', 'name', 'color', 'archived']);
        const patch: { expectedRevision: number; name?: string; color?: string; archived?: boolean } = { expectedRevision: input.revision('expected_revision') };
        if (input.has('name')) patch.name = input.text('name', 80);
        if (input.has('color')) patch.color = input.text('color', 40);
        if (input.has('archived')) patch.archived = input.bool('archived');
        return { status: 200, response: ctx.journal.editGoal(ctx.id, patch) };
      },
    },
    {
      method: 'GET', pattern: '/v1/agenda', auth: 'owner', idempotent: false,
      handler: ctx => {
        const query: Parameters<Journal['readAgenda']>[0] = {
          from: ctx.query.date('from'),
          until: ctx.query.date('until'),
          timeZone: ctx.query.timeZone('timezone'),
        };
        const executor = ctx.query.oneOf('executor', ['me', 'agent'] as const);
        if (executor !== undefined) query.executor = executor;
        const goalId = ctx.query.optional('goal_id');
        if (goalId !== undefined) query.goalId = goalId;
        return { status: 200, response: ctx.journal.readAgenda(query) };
      },
    },
    {
      method: 'GET', pattern: '/v1/tasks', auth: 'owner', idempotent: false,
      handler: ctx => {
        const filter: Parameters<Journal['listTasks']>[0] = { limit: ctx.query.limit() };
        const cursor = ctx.query.optional('cursor');
        if (cursor !== undefined) filter.cursor = cursor;
        const unscheduled = ctx.query.bool('unscheduled');
        if (unscheduled !== undefined) filter.unscheduled = unscheduled;
        const executor = ctx.query.oneOf('executor', ['me', 'agent'] as const);
        if (executor !== undefined) filter.executor = executor;
        const status = ctx.query.oneOf('status', ['open', 'done'] as const);
        if (status !== undefined) filter.status = status;
        const before = ctx.query.optionalDate('planned_before');
        if (before !== undefined) filter.plannedBefore = before;
        const goalId = ctx.query.optional('goal_id');
        if (goalId !== undefined) filter.goalId = goalId;
        return { status: 200, response: ctx.journal.listTasks(filter) };
      },
    },
    {
      method: 'POST', pattern: '/v1/tasks', auth: 'owner', idempotent: true,
      handler: ctx => {
        const input = fields(ctx.body, ['title', 'goal_id', 'executor', 'planned_for', 'local_time']);
        const plannedFor = input.has('planned_for') ? input.date('planned_for') : null;
        return {
          status: 201,
          response: ctx.journal.createTask({
            title: input.text('title', 200),
            goalId: input.has('goal_id') ? input.id('goal_id') : null,
            executor: input.oneOf('executor', ['me', 'agent'] as const, 'me'),
            plannedFor,
            localTime: input.time('local_time'),
          }),
        };
      },
    },
    {
      method: 'GET', pattern: '/v1/tasks/{id}', auth: 'owner', idempotent: false,
      handler: ctx => ({ status: 200, response: ctx.journal.getTask(ctx.id) }),
    },
    {
      method: 'PATCH', pattern: '/v1/tasks/{id}', auth: 'owner', idempotent: true,
      handler: ctx => {
        const input = fields(ctx.body, ['expected_revision', 'title', 'goal_id', 'planned_for', 'local_time']);
        const patch: Parameters<Journal['editTask']>[1] = { expectedRevision: input.revision('expected_revision') };
        if (input.has('title')) patch.title = input.text('title', 200);
        if (input.has('goal_id')) patch.goalId = input.id('goal_id');
        if (input.has('planned_for')) patch.plannedFor = input.date('planned_for');
        if (input.has('local_time')) patch.localTime = input.time('local_time');
        if (!input.has('title') && !input.has('goal_id') && !input.has('planned_for') && !input.has('local_time')) {
          throw invalid('除 expected_revision 外至少修改一个字段。');
        }
        return { status: 200, response: ctx.journal.editTask(ctx.id, patch) };
      },
    },
    {
      method: 'POST', pattern: '/v1/tasks/{id}/decision', auth: 'owner', idempotent: true,
      handler: ctx => {
        const input = fields(ctx.body, ['expected_revision', 'decision']);
        return { status: 200, response: ctx.journal.decideTask(ctx.id, input.revision('expected_revision'), input.oneOf('decision', ['complete', 'reopen'] as const)) };
      },
    },
    {
      method: 'GET', pattern: '/v1/records', auth: 'owner', idempotent: false,
      handler: ctx => {
        const filter: Parameters<Journal['listRecords']>[0] = { limit: ctx.query.limit() };
        const cursor = ctx.query.optional('cursor');
        if (cursor !== undefined) filter.cursor = cursor;
        const goalId = ctx.query.optional('goal_id');
        if (goalId !== undefined) filter.goalId = goalId;
        const from = ctx.query.optionalDate('from');
        if (from !== undefined) filter.from = from;
        const until = ctx.query.optionalDate('until');
        if (until !== undefined) filter.until = until;
        return { status: 200, response: ctx.journal.listRecords(filter) };
      },
    },
    {
      method: 'POST', pattern: '/v1/records', auth: 'owner', idempotent: true,
      handler: ctx => {
        const input = fields(ctx.body, ['goal_id', 'text', 'occurred_on']);
        return {
          status: 201,
          response: ctx.journal.createRecord({
            goalId: input.has('goal_id') ? input.id('goal_id') : null,
            text: input.text('text', 4000),
            occurredOn: input.requiredDate('occurred_on'),
          }),
        };
      },
    },
    {
      method: 'GET', pattern: '/v1/records/{id}', auth: 'owner', idempotent: false,
      handler: ctx => ({ status: 200, response: ctx.journal.getRecord(ctx.id) }),
    },
    {
      method: 'GET', pattern: '/v1/work-orders/{id}', auth: 'owner', idempotent: false,
      handler: ctx => ({ status: 200, response: ctx.journal.getWorkOrder(ctx.id) }),
    },
    {
      method: 'GET', pattern: '/v1/exports', auth: 'owner', idempotent: false,
      handler: ctx => ({ status: 200, response: ctx.journal.exportBackup() }),
    },
    {
      method: 'POST', pattern: '/v1/exports', auth: 'owner', idempotent: true,
      handler: ctx => {
        const input = fields(ctx.body, ['format']);
        input.oneOf('format', ['journal-backup-v1'] as const);
        return { status: 201, response: ctx.journal.exportBackup() };
      },
    },
    {
      method: 'POST', pattern: '/v1/imports', auth: 'owner', idempotent: true,
      handler: ctx => {
        const input = fields(ctx.body, ['format', 'schema_version', 'exported_at', 'goals', 'tasks', 'records', 'reviews', 'work_orders', 'source_ref']);
        if (input.has('source_ref')) throw invalid('当前版本暂不读取文件引用，请将备份 JSON 作为请求体提交。', 'unsupported_source_ref');
        return { status: 201, response: ctx.journal.previewImport(ctx.body) };
      },
    },
    {
      method: 'POST', pattern: '/v1/imports/{id}/apply', auth: 'owner', idempotent: true,
      handler: ctx => {
        const input = fields(ctx.body, ['expected_revision', 'fingerprint', 'selected_refs']);
        return {
          status: 200,
          response: ctx.journal.applyImport(ctx.id, {
            expectedRevision: input.revision('expected_revision'),
            fingerprint: input.text('fingerprint', 200),
            selectedRefs: input.textList('selected_refs', 10_000, 300),
          }),
        };
      },
    },
    {
      method: 'GET', pattern: '/v1/reviews', auth: 'owner', idempotent: false,
      handler: ctx => {
        const period = ctx.query.oneOf('period', ['week', 'month'] as const);
        if (period === undefined) throw invalid('查询参数 period 必须是 week 或 month。');
        return { status: 200, response: ctx.journal.findPeriodReview(period, ctx.query.date('start'), ctx.query.timeZone('timezone')) };
      },
    },
    {
      method: 'POST', pattern: '/v1/reviews', auth: 'owner', idempotent: true,
      handler: ctx => {
        const input = fields(ctx.body, ['period', 'start', 'timezone', 'mode']);
        const result = ctx.journal.draftReview(
          input.oneOf('period', ['week', 'month'] as const),
          input.requiredDate('start'),
          input.timeZone('timezone'),
          input.oneOf('mode', ['manual', 'draft'] as const, 'manual'),
        );
        return { status: result.created ? 201 : 200, response: result.review };
      },
    },
    {
      method: 'GET', pattern: '/v1/reviews/{id}', auth: 'owner', idempotent: false,
      handler: ctx => ({ status: 200, response: ctx.journal.getReview(ctx.id) }),
    },
    {
      method: 'PATCH', pattern: '/v1/reviews/{id}', auth: 'owner', idempotent: true,
      handler: ctx => {
        const input = fields(ctx.body, ['expected_revision', 'final_text']);
        return { status: 200, response: ctx.journal.finalizeReview(ctx.id, input.revision('expected_revision'), input.text('final_text', 4000)) };
      },
    },
  ];
}

function errorEnvelope(error: unknown, requestId: string): { status: number; body: JsonObject } {
  if (error instanceof DomainError) {
    return { status: error.status, body: { error: { code: error.code, message: error.message, retryable: error.retryable }, request_id: requestId } };
  }
  return { status: 500, body: { error: { code: 'internal', message: '服务内部错误，请查看日志并重试。', retryable: true }, request_id: requestId } };
}

function readBody(req: IncomingMessage, maxBytes: number): Promise<Json> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new DomainError(400, 'body_too_large', '请求体过大。'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve(null);
        return;
      }
      try {
        resolve(ensureJson(JSON.parse(Buffer.concat(chunks).toString('utf8'))));
      } catch {
        reject(new DomainError(400, 'invalid_json', '请求体不是有效的 JSON。'));
      }
    });
    req.on('error', () => { reject(new DomainError(400, 'invalid_body', '读取请求体失败。')); });
  });
}

function cookies(req: IncomingMessage): Map<string, string> {
  const result = new Map<string, string>();
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const index = part.indexOf('=');
    if (index > 0) result.set(part.slice(0, index).trim(), part.slice(index + 1).trim());
  }
  return result;
}

function checkHostAndOrigin(req: IncomingMessage): void {
  const host = req.headers.host ?? '';
  const hostname = host.split(':')[0];
  if (hostname !== '127.0.0.1' && hostname !== 'localhost' && hostname !== '[::1]') {
    throw new DomainError(403, 'invalid_host', '本机服务只接受回环地址访问。');
  }
  const origin = req.headers.origin;
  if (origin !== undefined) {
    let originHost: string;
    try {
      originHost = new URL(origin).host;
    } catch {
      throw new DomainError(403, 'invalid_origin', '不允许的来源。');
    }
    if (originHost !== host) throw new DomainError(403, 'invalid_origin', '不允许跨站请求本机服务。');
  }
}

function matchRoute(method: string, pathname: string, table: Route[]): { route: Route; id: string } | null {
  for (const route of table) {
    if (route.method !== method) continue;
    const patternParts = route.pattern.split('/');
    const pathParts = pathname.split('/');
    if (patternParts.length !== pathParts.length) continue;
    let id = '';
    const matches = patternParts.every((part, index) => {
      if (part === '{id}') {
        id = decodeURIComponent(pathParts[index] ?? '');
        return true;
      }
      return part === pathParts[index];
    });
    if (matches) return { route, id };
  }
  return null;
}

function send(res: ServerResponse, status: number, body: object, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers });
  res.end(JSON.stringify(body));
}

export function createAppServer(options: AppOptions): Server {
  const table = routes();
  return createServer((req, res) => {
    void (async () => {
      const requestId = randomUUID();
      try {
        checkHostAndOrigin(req);
        const url = new URL(req.url ?? '/', 'http://localhost');
        if (!url.pathname.startsWith('/v1/')) {
          await serveStatic(req, res, url.pathname, options.webDir);
          return;
        }
        const match = matchRoute(req.method ?? '', url.pathname, table);
        if (match === null) {
          const failure = errorEnvelope(new DomainError(404, 'not_found', '没有这个接口。'), requestId);
          send(res, failure.status, failure.body);
          return;
        }
        const { route, id } = match;
        let session: OwnerSession | null = null;
        if (route.auth === 'owner') {
          const token = cookies(req).get('journal_session');
          session = token === undefined ? null : options.sessions.lookup(token);
          if (session === null) {
            const failure = errorEnvelope(new DomainError(401, 'unauthorized', '请先打开本地服务提供的引导地址。'), requestId);
            send(res, failure.status, failure.body);
            return;
          }
          if (req.method !== 'GET') {
            if (req.headers['x-csrf-token'] !== session.csrfToken) {
              const failure = errorEnvelope(new DomainError(403, 'csrf_mismatch', '页面凭证已过期，请刷新后重试。'), requestId);
              send(res, failure.status, failure.body);
              return;
            }
          }
        }
        const maxBytes = route.pattern === '/v1/imports' ? MAX_IMPORT_BODY : MAX_BODY;
        const body = req.method === 'GET' ? null : await readBody(req, maxBytes);
        const ctx: Ctx = { journal: options.journal, sessions: options.sessions, id, query: new Query(url.searchParams), body, session, clock: options.clock };
        const exec = (): { status: number; response: object } => route.handler(ctx);
        if (route.idempotent) {
          const key = req.headers['idempotency-key'];
          if (typeof key !== 'string' || key.length < 8 || key.length > 128) {
            const failure = errorEnvelope(new DomainError(400, 'missing_idempotency_key', '写操作必须携带 8 到 128 字符的 Idempotency-Key。'), requestId);
            send(res, failure.status, failure.body);
            return;
          }
          const hashValue = bodyHash(body ?? null);
          const outcome = options.journal.store.tx(() =>
            withReceipt(options.journal.store, 'owner', `${route.method} ${route.pattern.replace('{id}', id)}`, key, hashValue,
              options.clock().toISOString(), exec));
          send(res, outcome.status, outcome.response);
          return;
        }
        const outcome = exec();
        if (route.pattern === '/v1/auth/session' && outcome.status === 200 && 'session_token' in outcome.response) {
          const sessionToken = outcome.response.session_token;
          const rest = Object.fromEntries(Object.entries(outcome.response).filter(([key]) => key !== 'session_token'));
          if (typeof sessionToken === 'string') {
            send(res, outcome.status, rest, {
              'set-cookie': `journal_session=${sessionToken}; Path=/; HttpOnly; SameSite=Strict`,
            });
            return;
          }
        }
        send(res, outcome.status, outcome.response);
      } catch (error) {
        if (!res.headersSent) {
          const failure = errorEnvelope(error, requestId);
          send(res, failure.status, failure.body);
        } else {
          res.end();
        }
        if (!(error instanceof DomainError)) console.error('未分类错误', error);
      }
    })();
  });
}
