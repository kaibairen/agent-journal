// M0.4 导入预览/应用与导出备份集成测试。
// 覆盖：备份恢复完整找回、预览不落库、重复应用不翻倍、冲突跳过、选择范围与历史未知降级。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startInstance, login, api } from './helpers.ts';
import type { Api, Started } from './helpers.ts';

async function connect(instance: Started): Promise<Api> {
  const session = await login(instance.port, instance.bootstrapToken);
  return api(instance.port, session.cookie, session.csrf);
}

async function exportFixture() {
  const source = await startInstance();
  try {
    const client = await connect(source);
    const goal = await client.post('/v1/goals', 'imp-goal-001', { name: '迁移项目', color: '#2d50b5' });
    assert.equal(goal.status, 201);

    const personal = await client.post('/v1/tasks', 'imp-task-001', {
      title: '跨备份恢复任务', goal_id: goal.body.id, planned_for: '2026-12-08', local_time: '09:30',
    });
    assert.equal(personal.status, 201);
    const moved = await client.patch(`/v1/tasks/${personal.body.id}`, 'imp-patch-001', {
      expected_revision: 1, planned_for: '2026-12-10',
    });
    assert.equal(moved.status, 200);
    const done = await client.post(`/v1/tasks/${personal.body.id}/decision`, 'imp-decision-001', {
      expected_revision: 2, decision: 'complete',
    });
    assert.equal(done.status, 200);

    const agent = await client.post('/v1/tasks', 'imp-task-002', {
      title: '智能体备份任务', goal_id: goal.body.id, executor: 'agent', planned_for: '2026-12-12',
    });
    assert.equal(agent.status, 201);
    assert.ok(agent.body.work_order_id, '智能体任务应有工作单');

    const record = await client.post('/v1/records', 'imp-record-001', {
      goal_id: goal.body.id, text: '备份前留下的事实', occurred_on: '2026-12-09',
    });
    assert.equal(record.status, 201);

    const drafted = await client.post('/v1/reviews', 'imp-review-001', {
      period: 'week', start: '2026-12-07', timezone: 'Asia/Shanghai', mode: 'manual',
    });
    assert.equal(drafted.status, 201);
    const finalized = await client.patch(`/v1/reviews/${drafted.body.id}`, 'imp-review-final-001', {
      expected_revision: drafted.body.revision, final_text: '备份里的手写周结定稿。',
    });
    assert.equal(finalized.status, 200);

    const postedExport = await client.post('/v1/exports', 'imp-export-001', { format: 'journal-backup-v1' });
    assert.equal(postedExport.status, 201);
    assert.equal(postedExport.body.format, 'journal-backup-v1');
    const exported = await client.get('/v1/exports');
    assert.equal(exported.status, 200);
    assert.equal(exported.body.format, 'journal-backup-v1');
    assert.equal(exported.body.schema_version, 1);
    assert.equal(exported.body.goals.length, 1);
    assert.equal(exported.body.tasks.length, 2);
    assert.equal(exported.body.records.length, 1);
    assert.equal(exported.body.reviews.length, 1);
    assert.equal(exported.body.work_orders.length, 1);
    const backupPersonal = exported.body.tasks.find((task: any) => task.id === personal.body.id);
    assert.ok(backupPersonal, '备份必须包含个人任务');
    assert.ok(backupPersonal.task_changes.length >= 3, '备份必须包含创建、改期和完成历史');

    return {
      backup: exported.body,
      goalId: goal.body.id,
      personalTaskId: personal.body.id,
      agentTaskId: agent.body.id,
      workOrderId: agent.body.work_order_id,
      recordId: record.body.id,
      reviewId: drafted.body.id,
      completedAt: done.body.completed_at,
      doneRevision: done.body.revision,
      finalText: finalized.body.final_text,
    };
  } finally {
    await source.close();
  }
}

function applyBody(preview: any) {
  return {
    expected_revision: preview.revision,
    fingerprint: preview.fingerprint,
    selected_refs: preview.candidate_refs,
  };
}

test('M0.4 导出备份后可在空白实例预览并应用，任务、工作单、手记和回顾完整找回', async () => {
  const fixture = await exportFixture();
  const target = await startInstance();
  try {
    const client = await connect(target);
    const preview = await client.post('/v1/imports', 'imp-preview-001', fixture.backup);
    assert.equal(preview.status, 201);
    assert.deepEqual(preview.body.counts, { goals: 1, tasks: 2, records: 1, reviews: 1 });
    assert.deepEqual(preview.body.conflicting_refs, []);
    assert.equal(preview.body.candidate_refs.length, 5);
    const previewReplay = await client.post('/v1/imports', 'imp-preview-001', fixture.backup);
    assert.equal(previewReplay.body.id, preview.body.id, '同键预览重放必须返回同一批次');

    const notWritten = await client.get(`/v1/tasks/${fixture.personalTaskId}`);
    assert.equal(notWritten.status, 404, '预览不能把任务写入领域表');

    const body = applyBody(preview.body);
    const applied = await client.post(`/v1/imports/${preview.body.id}/apply`, 'imp-apply-001', body);
    assert.equal(applied.status, 200);
    assert.equal(applied.body.batch_id, preview.body.id);
    assert.equal(applied.body.created, 5);
    assert.equal(applied.body.skipped, 0);

    const task = await client.get(`/v1/tasks/${fixture.personalTaskId}`);
    assert.equal(task.status, 200);
    assert.equal(task.body.title, '跨备份恢复任务');
    assert.equal(task.body.goal_id, fixture.goalId);
    assert.equal(task.body.original_planned_for, '2026-12-08');
    assert.equal(task.body.planned_for, '2026-12-10');
    assert.equal(task.body.local_time, '09:30');
    assert.equal(task.body.status, 'done');
    assert.equal(task.body.completed_at, fixture.completedAt);
    assert.equal(task.body.revision, fixture.doneRevision, '恢复必须保留任务修订，后续乐观锁才能接上');

    const agentTask = await client.get(`/v1/tasks/${fixture.agentTaskId}`);
    assert.equal(agentTask.body.work_order_id, fixture.workOrderId);
    const workOrder = await client.get(`/v1/work-orders/${fixture.workOrderId}`);
    assert.equal(workOrder.status, 200);
    assert.equal(workOrder.body.task_id, fixture.agentTaskId);
    assert.equal(workOrder.body.status, 'draft');

    const record = await client.get(`/v1/records/${fixture.recordId}`);
    assert.equal(record.body.text, '备份前留下的事实');
    assert.equal(record.body.goal_id, fixture.goalId);
    const review = await client.get('/v1/reviews?period=week&start=2026-12-07&timezone=Asia%2FShanghai');
    assert.equal(review.body.id, fixture.reviewId);
    assert.equal(review.body.final_text, fixture.finalText);

    const roundtrip = await client.get('/v1/exports');
    const roundtripData: any = { ...roundtrip.body };
    delete roundtripData.exported_at;
    const originalData: any = { ...fixture.backup };
    delete originalData.exported_at;
    assert.deepEqual(roundtripData, originalData, '恢复后的再次导出应与原备份只有导出时间不同');

    const replay = await client.post(`/v1/imports/${preview.body.id}/apply`, 'imp-apply-001', body);
    assert.equal(replay.status, 200);
    assert.deepEqual(replay.body, applied.body, '同键重放必须返回原回执');
    const again = await client.post(`/v1/imports/${preview.body.id}/apply`, 'imp-apply-002', body);
    assert.equal(again.status, 200);
    assert.deepEqual(again.body, applied.body, '批次已应用后不能用新键重复写入');
    const tasks = await client.get('/v1/tasks?limit=100');
    assert.equal(tasks.body.items.length, 2, '重复 apply 不能让任务翻倍');
  } finally {
    await target.close();
  }
});

test('M0.4 ID 冲突只跳过，不覆盖库中现有实体', async () => {
  const fixture = await exportFixture();
  const target = await startInstance();
  try {
    const client = await connect(target);
    const firstPreview = await client.post('/v1/imports', 'imp-preview-010', fixture.backup);
    assert.equal(firstPreview.status, 201);
    const firstApply = await client.post(`/v1/imports/${firstPreview.body.id}/apply`, 'imp-apply-010', applyBody(firstPreview.body));
    assert.equal(firstApply.status, 200);

    const changedBackup: any = JSON.parse(JSON.stringify(fixture.backup));
    const changedTask = changedBackup.tasks.find((task: any) => task.id === fixture.personalTaskId);
    changedTask.title = '冲突文件里的篡改标题';
    changedBackup.goals[0].name = '冲突文件里的项目名';

    const preview = await client.post('/v1/imports', 'imp-preview-011', changedBackup);
    assert.equal(preview.status, 201);
    assert.notEqual(preview.body.fingerprint, firstPreview.body.fingerprint, '业务内容变化必须改变指纹');
    assert.ok(preview.body.conflicting_refs.includes(`task:${fixture.personalTaskId}`));
    assert.ok(preview.body.conflicting_refs.includes(`goal:${fixture.goalId}`));
    const applied = await client.post(`/v1/imports/${preview.body.id}/apply`, 'imp-apply-011', applyBody(preview.body));
    assert.equal(applied.status, 200);
    assert.equal(applied.body.created, 0);
    assert.equal(applied.body.skipped, 5);

    const task = await client.get(`/v1/tasks/${fixture.personalTaskId}`);
    assert.equal(task.body.title, '跨备份恢复任务', '冲突任务不能覆盖现有标题');
    const goals = await client.get('/v1/goals');
    assert.equal(goals.body.items.find((goal: any) => goal.id === fixture.goalId).name, '迁移项目', '冲突项目不能覆盖现有名称');
  } finally {
    await target.close();
  }
});

test('M0.4 完成时间未知的历史不伪填完成日期或周期统计', async () => {
  const fixture = await exportFixture();
  const backup: any = JSON.parse(JSON.stringify(fixture.backup));
  const task = backup.tasks.find((entry: any) => entry.id === fixture.personalTaskId);
  task.completed_at = null;
  task.completion_known = false;
  task.task_changes = task.task_changes.filter((change: any) => change.kind !== 'complete');

  const target = await startInstance();
  try {
    const client = await connect(target);
    const preview = await client.post('/v1/imports', 'imp-preview-070', backup);
    assert.equal(preview.status, 201);
    assert.ok(preview.body.warnings.some((warning: string) => warning.includes('完成时间未知')));
    const applied = await client.post(`/v1/imports/${preview.body.id}/apply`, 'imp-apply-070', applyBody(preview.body));
    assert.equal(applied.status, 200);

    const restored = await client.get(`/v1/tasks/${fixture.personalTaskId}`);
    assert.equal(restored.body.status, 'done');
    assert.equal(restored.body.completed_at, null, '历史未知时不能伪造完成时刻');
    const review = await client.get('/v1/reviews?period=week&start=2026-12-07&timezone=Asia%2FShanghai');
    assert.equal(review.body.done_by_period_end, 0, '没有完成决定历史就不能计入截止完成数');
    const exported = await client.get('/v1/exports');
    const exportedTask = exported.body.tasks.find((entry: any) => entry.id === fixture.personalTaskId);
    assert.equal(exportedTask.completion_known, false, '再次导出必须保留历史未知标记');
  } finally {
    await target.close();
  }
});

test('M0.4 同周期回顾即使 ID 不同也按冲突跳过，不覆盖原定稿', async () => {
  const fixture = await exportFixture();
  const target = await startInstance();
  try {
    const client = await connect(target);
    const existing = await client.post('/v1/reviews', 'imp-review-existing-060', {
      period: 'week', start: '2026-12-07', timezone: 'Asia/Shanghai', mode: 'manual',
    });
    assert.equal(existing.status, 201);
    const finalized = await client.patch(`/v1/reviews/${existing.body.id}`, 'imp-review-final-060', {
      expected_revision: existing.body.revision, final_text: '目标库原来的手写周结。',
    });
    assert.equal(finalized.status, 200);

    const preview = await client.post('/v1/imports', 'imp-preview-060', fixture.backup);
    assert.equal(preview.status, 201);
    assert.ok(preview.body.conflicting_refs.includes(`review:${fixture.reviewId}`));
    const applied = await client.post(`/v1/imports/${preview.body.id}/apply`, 'imp-apply-060', applyBody(preview.body));
    assert.equal(applied.status, 200);
    assert.equal(applied.body.created, 4);
    assert.equal(applied.body.skipped, 1);

    const review = await client.get('/v1/reviews?period=week&start=2026-12-07&timezone=Asia%2FShanghai');
    assert.equal(review.body.id, existing.body.id, '同周期回顾必须保留已有 ID');
    assert.equal(review.body.final_text, '目标库原来的手写周结。');
  } finally {
    await target.close();
  }
});

test('M0.4 指纹或修订不匹配的 apply 被拒绝且不写入', async () => {
  const fixture = await exportFixture();
  const target = await startInstance();
  try {
    const client = await connect(target);
    const preview = await client.post('/v1/imports', 'imp-preview-050', fixture.backup);
    assert.equal(preview.status, 201);

    const badFingerprint = await client.post(`/v1/imports/${preview.body.id}/apply`, 'imp-apply-badfp', {
      ...applyBody(preview.body), fingerprint: '0'.repeat(64),
    });
    assert.equal(badFingerprint.status, 409);
    assert.equal(badFingerprint.body.error.code, 'fingerprint_mismatch');
    const badRevision = await client.post(`/v1/imports/${preview.body.id}/apply`, 'imp-apply-badrev', {
      ...applyBody(preview.body), expected_revision: preview.body.revision + 1,
    });
    assert.equal(badRevision.status, 409);
    assert.equal(badRevision.body.error.code, 'version_conflict');
    const missing = await client.get(`/v1/tasks/${fixture.personalTaskId}`);
    assert.equal(missing.status, 404, '被拒绝的 apply 不能留下部分写入');

    const applied = await client.post(`/v1/imports/${preview.body.id}/apply`, 'imp-apply-050', applyBody(preview.body));
    assert.equal(applied.status, 200);
    assert.equal(applied.body.created, 5);

    const unsupported: any = { ...fixture.backup, schema_version: 2 };
    const invalidPreview = await client.post('/v1/imports', 'imp-preview-bad-050', unsupported);
    assert.equal(invalidPreview.status, 422);
    assert.equal(invalidPreview.body.error.code, 'invalid_backup');
  } finally {
    await target.close();
  }
});

test('M0.4 selected_refs 控制导入范围，未选关联按降级引用处理', async () => {
  const fixture = await exportFixture();
  const backup: any = JSON.parse(JSON.stringify(fixture.backup));
  backup.records[0].task_id = fixture.personalTaskId;
  const target = await startInstance();
  try {
    const client = await connect(target);
    const preview = await client.post('/v1/imports', 'imp-preview-040', backup);
    assert.equal(preview.status, 201);
    const selectedRefs = preview.body.candidate_refs.filter((ref: string) => ref !== `task:${fixture.personalTaskId}`);
    const applied = await client.post(`/v1/imports/${preview.body.id}/apply`, 'imp-apply-040', {
      ...applyBody(preview.body),
      selected_refs: selectedRefs,
    });
    assert.equal(applied.status, 200);
    assert.equal(applied.body.created, 4);
    assert.ok(applied.body.warnings.some((warning: string) => warning.includes('手记') && warning.includes('任务未随备份导入')));

    const missing = await client.get(`/v1/tasks/${fixture.personalTaskId}`);
    assert.equal(missing.status, 404);
    const record = await client.get(`/v1/records/${fixture.recordId}`);
    assert.equal(record.body.task_id, null, '未选中的任务关联应省略');
    const agent = await client.get(`/v1/tasks/${fixture.agentTaskId}`);
    assert.equal(agent.status, 200, '其他被选中的任务仍应导入');
  } finally {
    await target.close();
  }
});

test('M0.4 不同类型使用相同 ID 时引用和候选项不互相占位', async () => {
  const fixture = await exportFixture();
  const backup: any = JSON.parse(JSON.stringify(fixture.backup));
  backup.records[0].id = fixture.personalTaskId;

  const target = await startInstance();
  try {
    const client = await connect(target);
    const preview = await client.post('/v1/imports', 'imp-preview-030', backup);
    assert.equal(preview.status, 201);
    assert.ok(preview.body.candidate_refs.includes(`task:${fixture.personalTaskId}`));
    assert.ok(preview.body.candidate_refs.includes(`record:${fixture.personalTaskId}`));
    const applied = await client.post(`/v1/imports/${preview.body.id}/apply`, 'imp-apply-030', applyBody(preview.body));
    assert.equal(applied.status, 200);
    assert.equal(applied.body.created, 5);

    const task = await client.get(`/v1/tasks/${fixture.personalTaskId}`);
    assert.equal(task.body.title, '跨备份恢复任务');
    const record = await client.get(`/v1/records/${fixture.personalTaskId}`);
    assert.equal(record.body.text, '备份前留下的事实');
  } finally {
    await target.close();
  }
});

test('M0.4 悬空引用进入 warnings，应用时降级为日常或省略关联', async () => {
  const fixture = await exportFixture();
  const backup: any = JSON.parse(JSON.stringify(fixture.backup));
  const task = backup.tasks.find((entry: any) => entry.id === fixture.personalTaskId);
  task.goal_id = 'g_missing';
  const record = backup.records.find((entry: any) => entry.id === fixture.recordId);
  record.task_id = fixture.personalTaskId;
  backup.records[0].goal_id = 'g_missing';

  const target = await startInstance();
  try {
    const client = await connect(target);
    const preview = await client.post('/v1/imports', 'imp-preview-020', backup);
    assert.equal(preview.status, 201);
    assert.ok(preview.body.warnings.some((warning: string) => warning.includes('项目不存在')));
    const applied = await client.post(`/v1/imports/${preview.body.id}/apply`, 'imp-apply-020', applyBody(preview.body));
    assert.equal(applied.status, 200);
    assert.ok(applied.body.warnings.length >= preview.body.warnings.length);

    const restoredTask = await client.get(`/v1/tasks/${fixture.personalTaskId}`);
    assert.equal(restoredTask.body.goal_id, null, '缺失项目应降级为日常');
    const restoredRecord = await client.get(`/v1/records/${fixture.recordId}`);
    assert.equal(restoredRecord.body.goal_id, null);
    assert.equal(restoredRecord.body.task_id, fixture.personalTaskId, '任务本身已导入时手记关联应保留');
  } finally {
    await target.close();
  }
});
