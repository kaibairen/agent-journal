// 业务日期是不带时刻的本地自然日（YYYY-MM-DD）；瞬间用 UTC，按 IANA 时区换算。
// 浏览器与本机服务共用本文件，因此只依赖标准 JavaScript。

const LOCAL_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const LOCAL_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY_MS = 86_400_000;

export function isLocalDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = LOCAL_DATE.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const probe = new Date(Date.UTC(year, month - 1, day));
  return probe.getUTCFullYear() === year && probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day;
}

export function isLocalTime(value: unknown): value is string {
  return typeof value === 'string' && LOCAL_TIME.test(value);
}

export function isTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || value === '') return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function dayNumber(date: string): number {
  const parts = date.split('-').map(Number);
  const year = parts[0] ?? 0, month = parts[1] ?? 1, day = parts[2] ?? 1;
  return Date.UTC(year, month - 1, day) / DAY_MS;
}

function fromDayNumber(days: number): string {
  return new Date(days * DAY_MS).toISOString().slice(0, 10);
}

/** 加减本地自然日；不经过毫秒时长，因此不受夏令时影响。 */
export function addDays(date: string, days: number): string {
  return fromDayNumber(dayNumber(date) + days);
}

export function daysBetween(from: string, until: string): number {
  return dayNumber(until) - dayNumber(from);
}

/** 周一为一周的第一天。 */
export function mondayOf(date: string): string {
  const weekday = new Date(dayNumber(date) * DAY_MS).getUTCDay();
  return addDays(date, -((weekday + 6) % 7));
}

export function monthStart(date: string): string {
  return date.slice(0, 8) + '01';
}

export function nextMonthStart(date: string): string {
  const parts = date.split('-').map(Number);
  const year = parts[0] ?? 0, month = parts[1] ?? 1;
  return month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;
}

export type Period = 'week' | 'month';

export function periodEnd(period: Period, start: string): string {
  return period === 'week' ? addDays(start, 7) : nextMonthStart(start);
}

export function isPeriodStart(period: Period, start: string): boolean {
  return period === 'week' ? mondayOf(start) === start : monthStart(start) === start;
}

/** 周几的中文短名，0=周日。 */
export function weekdayName(date: string): string {
  return `周${'日一二三四五六'.charAt(new Date(dayNumber(date) * DAY_MS).getUTCDay())}`;
}

interface ZonedParts {
  date: string;
  minutes: number;
}

function zonedParts(instant: Date, timeZone: string): ZonedParts {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(instant);
  const pick = (type: string): string => parts.find(part => part.type === type)?.value ?? '00';
  return {
    date: `${pick('year')}-${pick('month')}-${pick('day')}`,
    minutes: Number(pick('hour')) * 60 + Number(pick('minute')),
  };
}

/** 某个瞬间在指定时区的本地日期。 */
export function localDateOf(instant: Date, timeZone: string): string {
  return zonedParts(instant, timeZone).date;
}

/** 某个瞬间在指定时区的本地时刻（HH:mm）。 */
export function localTimeOf(instant: Date, timeZone: string): string {
  const minutes = zonedParts(instant, timeZone).minutes;
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/**
 * 本地日期 00:00 对应的 UTC 瞬间。午夜因夏令时不存在时，取当天第一个有效时刻。
 */
export function startOfLocalDay(date: string, timeZone: string): Date {
  const target = dayNumber(date) * 1440;
  let guess = target * 60_000;
  for (let i = 0; i < 4; i++) {
    const parts = zonedParts(new Date(guess), timeZone);
    const delta = target - (dayNumber(parts.date) * 1440 + parts.minutes);
    if (delta === 0) break;
    guess += delta * 60_000;
  }
  while (localDateOf(new Date(guess), timeZone) < date) guess += 60_000 * 15;
  while (localDateOf(new Date(guess - 60_000), timeZone) === date) guess -= 60_000;
  return new Date(guess);
}

/** 个人任务「延期一天」：以计划日与今天中较晚的一天为基准。 */
export function postponeTarget(plannedFor: string | null, today: string): string {
  const base = plannedFor !== null && plannedFor > today ? plannedFor : today;
  return addDays(base, 1);
}
