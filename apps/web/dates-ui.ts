// 浏览器里的日期展示与区间计算；自然日规则直接复用共享实现。
import {
  addDays as sharedAddDays,
  mondayOf as sharedMondayOf,
  monthStart as sharedMonthStart,
  nextMonthStart as sharedNextMonthStart,
  postponeTarget as sharedPostponeTarget,
  weekdayName as sharedWeekdayName,
} from './shared/dates.ts';

export const addDays = sharedAddDays;
export const mondayOf = sharedMondayOf;
export const monthStart = sharedMonthStart;
export const nextMonthStart = sharedNextMonthStart;
export const postponeTarget = sharedPostponeTarget;
export const weekdayName = sharedWeekdayName;

export interface DateRange {
  from: string;
  until: string;
}

export function rangeFor(view: 'current' | 'week' | 'month', today: string): DateRange {
  if (view === 'week') {
    const from = mondayOf(today);
    return { from, until: addDays(from, 7) };
  }
  if (view === 'month') {
    return { from: monthStart(today), until: nextMonthStart(today) };
  }
  return { from: today, until: addDays(today, 1) };
}

export function datesBetween(from: string, until: string): string[] {
  const result: string[] = [];
  for (let date = from; date < until && result.length < 40; date = addDays(date, 1)) result.push(date);
  return result;
}

export function weekDates(today: string): string[] {
  const start = mondayOf(today);
  return datesBetween(start, addDays(start, 7));
}

export function monthDates(today: string): string[] {
  return datesBetween(monthStart(today), nextMonthStart(today));
}

/** 周一为 0，周日为 6。日期字符串按 UTC 正午取星期，避免本地时区偏移。 */
export function mondayFirstIndex(date: string): number {
  return (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;
}

export function shortDate(date: string): string {
  return date.slice(5).replace('-', '/');
}

export function chineseMonthDay(date: string): string {
  return `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日`;
}

export function monthTitle(date: string): string {
  return `${date.slice(0, 4)} 年 ${Number(date.slice(5, 7))} 月`;
}

export function currentTime(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

export function localToday(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function timeValue(time: string | null): string {
  return time ?? '99:99';
}

export function compareNullableTime(a: string | null, b: string | null): number {
  return timeValue(a).localeCompare(timeValue(b));
}
