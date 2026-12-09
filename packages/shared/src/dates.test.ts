import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays, daysBetween, mondayOf, monthStart, nextMonthStart, periodEnd, isPeriodStart,
  isLocalDate, isLocalTime, isTimeZone, localDateOf, startOfLocalDay, postponeTarget,
} from './dates.ts';

test('mondayOf 以周一为周首', () => {
  assert.equal(mondayOf('2026-12-07'), '2026-12-07');
  assert.equal(mondayOf('2026-12-13'), '2026-12-07');
  assert.equal(mondayOf('2026-12-08'), '2026-12-07');
  assert.equal(mondayOf('2026-01-01'), '2025-12-29');
});

test('addDays 跨月跨年', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-12-01', -1), '2026-11-30');
  assert.equal(addDays('2024-02-28', 1), '2024-02-29');
  assert.equal(daysBetween('2026-12-07', '2026-12-14'), 7);
});

test('periodEnd 与 isPeriodStart', () => {
  assert.equal(periodEnd('week', '2026-12-07'), '2026-12-14');
  assert.equal(periodEnd('month', '2026-12-01'), '2027-01-01');
  assert.ok(isPeriodStart('week', '2026-12-07'));
  assert.ok(!isPeriodStart('week', '2026-12-08'));
  assert.ok(isPeriodStart('month', '2026-12-01'));
  assert.ok(!isPeriodStart('month', '2026-12-02'));
  assert.equal(monthStart('2026-12-15'), '2026-12-01');
  assert.equal(nextMonthStart('2026-12-15'), '2027-01-01');
});

test('输入校验守卫', () => {
  assert.ok(isLocalDate('2026-12-09'));
  assert.ok(!isLocalDate('2026-2-9'));
  assert.ok(!isLocalDate('2026-13-01'));
  assert.ok(isLocalTime('09:30'));
  assert.ok(!isLocalTime('25:00'));
  assert.ok(isTimeZone('Asia/Shanghai'));
  assert.ok(!isTimeZone('Not/AZone'));
  assert.ok(!isTimeZone(''));
});

test('startOfLocalDay 与时区换算互逆', () => {
  const start = startOfLocalDay('2026-12-09', 'Asia/Shanghai');
  assert.equal(localDateOf(start, 'Asia/Shanghai'), '2026-12-09');
  assert.equal(start.toISOString(), '2026-12-08T16:00:00.000Z');
  const laStart = startOfLocalDay('2026-12-09', 'America/Los_Angeles');
  assert.equal(localDateOf(laStart, 'America/Los_Angeles'), '2026-12-09');
  assert.notEqual(start.toISOString(), laStart.toISOString());
});

test('postponeTarget 以计划日与今天较晚者为基准', () => {
  assert.equal(postponeTarget('2026-12-10', '2026-12-09'), '2026-12-11');
  assert.equal(postponeTarget('2026-12-05', '2026-12-09'), '2026-12-10');
  assert.equal(postponeTarget(null, '2026-12-09'), '2026-12-10');
});
