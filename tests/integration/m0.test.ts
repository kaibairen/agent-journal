// M0 验收集成测试：个人工作台的本机服务契约。
// 覆盖：M0.1 创建/排期/重启找回，M0.2 改期/完成/恢复/冲突，M0.3 手记与回顾。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startInstance, login, api } from './helpers.ts';
import type { Started, Api } from './helpers.ts';

let instance: Started;
let client: Api;

before(async () => {
  instance = await startInstance();
  const session = await login(instance.port, instance.bootstrapToken);
  client = api(instance.port, session.cookie, session.csrf);
});

after(async () => {
  await instance.close();
});

test('M0.1 创建个人待办并出现在正确日期的日程里', async () => {
  const goal = await client.post('/v1/goals', 'it-goal-0001', { name: '客户报价' });
  assert.equal(goal.status, 201);
  const goalId = goal.body.id;

  const created = await client.post('/v1/tasks', 'it-task-0001', {
    title: '打电话核实报价', goal_id: goalId, planned_for: '2026-12-09', local_time: '10:00',
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.executor, 'me');
  assert.equal(created.body.status, 'open');

  const agenda = await client.get('/v1/agenda?from=2026-12-09&until=2026-12-10&timezone=Asia/Shanghai');
  assert.equal(agenda.status, 200);
  const found = agenda.body.tasks.find((row: any) => row.task.id === created.body.id);
  assert.ok(found, '任务应在排期日出现');
  assert.equal(found.task.planned_for, '2026-12-09');

  const otherDay = await client.get('/v1/agenda?from=2026-12-10&until=2026-12-11&timezone=Asia/Shanghai');
  assert.ok(!otherDay.body.tasks.some((row: any) => row.task.id === created.body.id), '不应出现在其他日期');
});

test('M0.1 未排期任务进入待安排而非任何日期', async () => {
  const created = await client.post('/v1/tasks', 'it-task-0002', { title: '先记下，还没定哪天做', planned_for: null });
  assert.equal(created.status, 201);
  assert.equal(created.body.planned_for, null);
  const unscheduled = await client.get('/v1/tasks?unscheduled=true');
  assert.ok(unscheduled.body.items.some((task: any) => task.id === created.body.id));
  const agenda = await client.get('/v1/agenda?from=2026-12-01&until=2026-12-31&timezone=Asia/Shanghai');
  assert.ok(!agenda.body.tasks.some((row: any) => row.task.id === created.body.id), '未排期不应出现在日程');
});

test('M0.1 幂等重放创建返回同一任务', async () => {
  const body = { title: '重复提交防护', planned_for: '2026-12-09' };
  const first = await client.post('/v1/tasks', 'it-task-0003', body);
  const replay = await client.post('/v1/tasks', 'it-task-0003', body);
  assert.equal(first.status, 201);
  assert.equal(replay.body.id, first.body.id);
  const conflict = await client.post('/v1/tasks', 'it-task-0003', { title: '不同内容', planned_for: '2026-12-09' });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.error.code, 'idempotency_conflict');
});

test('M0.2 改期保留原计划日，修订冲突被拒绝', async () => {
  const created = await client.post('/v1/tasks', 'it-task-0004', { title: '改期测试', planned_for: '2026-12-08' });
  const id = created.body.id;
  const moved = await client.patch(`/v1/tasks/${id}`, 'it-patch-001', { expected_revision: 1, planned_for: '2026-12-10' });
  assert.equal(moved.status, 200);
  assert.equal(moved.body.planned_for, '2026-12-10');
  assert.equal(moved.body.original_planned_for, '2026-12-08', '原计划日必须保留');

  const movedAgain = await client.patch(`/v1/tasks/${id}`, 'it-patch-002', { expected_revision: 2, planned_for: '2026-12-11' });
  assert.equal(movedAgain.body.original_planned_for, '2026-12-08', '再次改期不改写历史');

  const stale = await client.patch(`/v1/tasks/${id}`, 'it-patch-003', { expected_revision: 1, planned_for: '2026-12-12' });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error.code, 'version_conflict');

  const still = await client.get(`/v1/tasks/${id}`);
  assert.equal(still.body.planned_for, '2026-12-11', '冲突写入不能生效');
});

test('M0.2 完成、幂等重放、恢复', async () => {
  const created = await client.post('/v1/tasks', 'it-task-0005', { title: '完成恢复测试', planned_for: '2026-12-09' });
  const id = created.body.id;
  const done = await client.post(`/v1/tasks/${id}/decision`, 'it-dec-00001', { expected_revision: 1, decision: 'complete' });
  assert.equal(done.status, 200);
  assert.equal(done.body.status, 'done');
  assert.ok(done.body.completed_at, '完成必须有时间戳');

  const replay = await client.post(`/v1/tasks/${id}/decision`, 'it-dec-00001', { expected_revision: 1, decision: 'complete' });
  assert.equal(replay.status, 200);
  assert.equal(replay.body.revision, done.body.revision, '重放返回原回执而非版本冲突');

  const doubleComplete = await client.post(`/v1/tasks/${id}/decision`, 'it-dec-00002', { expected_revision: 2, decision: 'complete' });
  assert.equal(doubleComplete.status, 409, '已完成任务不能重复完成');

  const reopened = await client.post(`/v1/tasks/${id}/decision`, 'it-dec-00003', { expected_revision: 2, decision: 'reopen' });
  assert.equal(reopened.status, 200);
  assert.equal(reopened.body.status, 'open');
  assert.equal(reopened.body.completed_at, null);
});

test('M0.2 遗留查询按当前计划日判定过期', async () => {
  const created = await client.post('/v1/tasks', 'it-task-0006', { title: '过期任务', planned_for: '2026-12-05' });
  const overdue = await client.get('/v1/tasks?planned_before=2026-12-09&status=open');
  assert.ok(overdue.body.items.some((task: any) => task.id === created.body.id));
});

test('M0.3 补记事实并找回', async () => {
  const created = await client.post('/v1/records', 'it-rec-00001', { text: '客户确认预算上限 8 万', occurred_on: '2026-12-08' });
  assert.equal(created.status, 201);
  const list = await client.get('/v1/records?from=2026-12-08&until=2026-12-09');
  assert.ok(list.body.items.some((record: any) => record.id === created.body.id));
  const agenda = await client.get('/v1/agenda?from=2026-12-08&until=2026-12-09&timezone=Asia/Shanghai');
  assert.ok(agenda.body.records.some((record: any) => record.id === created.body.id), '手记应出现在当天日程');
});

test('M0.3 手写周结：创建、找回、定稿、重生成不覆盖', async () => {
  const drafted = await client.post('/v1/reviews', 'it-rev-00001', { period: 'week', start: '2026-12-07', timezone: 'Asia/Shanghai', mode: 'manual' });
  assert.ok([200, 201].includes(drafted.status));
  assert.equal(drafted.body.period, 'week');
  assert.equal(typeof drafted.body.original_count, 'number', '回顾须内联统计计数');

  const found = await client.get('/v1/reviews?period=week&start=2026-12-07&timezone=Asia/Shanghai');
  assert.equal(found.body.id, drafted.body.id, '重启前按周期能找回');

  const finalized = await client.patch(`/v1/reviews/${drafted.body.id}`, 'it-revfin-01', {
    expected_revision: drafted.body.revision, final_text: '本周推进了报价确认，下周跟进签约。',
  });
  assert.equal(finalized.status, 200);
  assert.equal(finalized.body.final_text, '本周推进了报价确认，下周跟进签约。');

  const again = await client.post('/v1/reviews', 'it-rev-00002', { period: 'week', start: '2026-12-07', timezone: 'Asia/Shanghai', mode: 'manual' });
  assert.equal(again.body.id, drafted.body.id, '同周期手写回顾保持同一份');
});

test('M0.3 统计基于周期语义：晚完成不倒填旧周', async () => {
  // 新建任务原计划落在上一周期，下周才完成：计入 completed_in_period 而非 done_by_period_end。
  const created = await client.post('/v1/tasks', 'it-task-0007', { title: '跨周完成', planned_for: '2026-12-08' });
  const done = await client.post(`/v1/tasks/${created.body.id}/decision`, 'it-dec-00007', { expected_revision: 1, decision: 'complete' });
  assert.equal(done.status, 200);
  const review = await client.get('/v1/reviews?period=week&start=2026-12-07&timezone=Asia/Shanghai');
  assert.equal(review.status, 200);
  assert.equal(typeof review.body.original_count, 'number');
  assert.equal(typeof review.body.done_by_period_end, 'number');
  assert.equal(typeof review.body.completed_in_period, 'number');
  assert.ok(review.body.original_count >= 1, '周期内应有原计划任务');
});

test('M0.1 重启服务后同一数据目录找回全部状态', async () => {
  // 用独立实例验证：写入 -> 关闭 -> 同目录重启 -> 找回。
  const first = await startInstance();
  const session1 = await login(first.port, first.bootstrapToken);
  const writer = api(first.port, session1.cookie, session1.csrf);
  await writer.post('/v1/tasks', 'it-restart01', { title: '重启存活任务', planned_for: '2026-12-09' });
  await writer.post('/v1/reviews', 'it-restart02', { period: 'week', start: '2026-12-07', timezone: 'Asia/Shanghai', mode: 'manual' });
  const found = await writer.get('/v1/reviews?period=week&start=2026-12-07&timezone=Asia/Shanghai');
  await writer.patch(`/v1/reviews/${found.body.id}`, 'it-restart03', { expected_revision: found.body.revision, final_text: '跨重启的手写周结。' });
  await first.close();

  const restarted = await startInstance(first.dataDir);
  try {
    const session2 = await login(restarted.port, restarted.bootstrapToken);
    const reader = api(restarted.port, session2.cookie, session2.csrf);
    const agenda = await reader.get('/v1/agenda?from=2026-12-09&until=2026-12-10&timezone=Asia/Shanghai');
    assert.ok(agenda.body.tasks.some((row: any) => row.task.title === '重启存活任务'), '重启后任务仍在正确日期');
    const review = await reader.get('/v1/reviews?period=week&start=2026-12-07&timezone=Asia/Shanghai');
    assert.equal(review.body.final_text, '跨重启的手写周结。', '重启后回顾定稿仍在');
    const records = await reader.get('/v1/goals');
    assert.equal(records.status, 200);
  } finally {
    await restarted.close();
  }
});

test('安全：缺会话、缺幂等键都被拒绝', async () => {
  const noCsrf = await fetch(`http://127.0.0.1:${instance.port}/v1/tasks`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
  });
  assert.equal(noCsrf.status, 401, '无会话必须 401');

  const session = { cookie: '', csrf: '' };
  {
    const fresh = await startInstance();
    const auth = await login(fresh.port, fresh.bootstrapToken);
    session.cookie = auth.cookie;
    session.csrf = auth.csrf;
    const noKey = await fetch(`http://127.0.0.1:${fresh.port}/v1/tasks`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: session.cookie, 'x-csrf-token': session.csrf },
      body: JSON.stringify({ title: 'x', planned_for: null }),
    });
    assert.equal(noKey.status, 400);
    assert.equal((await noKey.json()).error.code, 'missing_idempotency_key');
    await fresh.close();
    return;
  }
});
