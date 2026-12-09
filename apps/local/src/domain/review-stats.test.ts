import { test } from 'node:test';
import assert from 'node:assert/strict';
import { periodStats } from './review-stats.ts';

const START = '2026-12-07T16:00:00.000Z';
const END = '2026-12-14T16:00:00.000Z';
const AFTER = '2026-12-20T00:00:00.000Z';

test('晚完成不倒填：周期结束后才完成不计入 doneByPeriodEnd', () => {
  const stats = periodStats({
    originalTaskIds: ['t1'],
    decisions: [{ taskId: 't1', kind: 'complete', at: '2026-12-15T00:00:00.000Z' }],
    periodStart: START, periodEnd: END, now: AFTER,
  });
  assert.equal(stats.originalCount, 1);
  assert.equal(stats.doneByPeriodEnd, 0, '周期结束后完成不算按期完成');
  assert.deepEqual(stats.completedInPeriod, [], '完成发生在周期外');
});

test('周期内完成计入两个口径', () => {
  const stats = periodStats({
    originalTaskIds: ['t1'],
    decisions: [{ taskId: 't1', kind: 'complete', at: '2026-12-09T10:00:00.000Z' }],
    periodStart: START, periodEnd: END, now: AFTER,
  });
  assert.equal(stats.doneByPeriodEnd, 1);
  assert.deepEqual(stats.completedInPeriod, ['t1']);
});

test('完成后又恢复：以期末状态为准', () => {
  const stats = periodStats({
    originalTaskIds: ['t1'],
    decisions: [
      { taskId: 't1', kind: 'complete', at: '2026-12-09T10:00:00.000Z' },
      { taskId: 't1', kind: 'reopen', at: '2026-12-10T10:00:00.000Z' },
    ],
    periodStart: START, periodEnd: END, now: AFTER,
  });
  assert.equal(stats.doneByPeriodEnd, 0, '期末处于恢复状态不算完成');
});

test('非原计划任务的周期内完成也计入 completedInPeriod', () => {
  const stats = periodStats({
    originalTaskIds: ['t1'],
    decisions: [{ taskId: 't9', kind: 'complete', at: '2026-12-09T10:00:00.000Z' }],
    periodStart: START, periodEnd: END, now: AFTER,
  });
  assert.deepEqual(stats.completedInPeriod, ['t9'], '临时加进周期并完成的工作要算实绩');
  assert.equal(stats.originalCount, 1);
});

test('周期进行中（now < periodEnd）按目前状态统计', () => {
  const stats = periodStats({
    originalTaskIds: ['t1'],
    decisions: [{ taskId: 't1', kind: 'complete', at: '2026-12-09T10:00:00.000Z' }],
    periodStart: START, periodEnd: END, now: '2026-12-10T00:00:00.000Z',
  });
  assert.equal(stats.doneByPeriodEnd, 1);
});
