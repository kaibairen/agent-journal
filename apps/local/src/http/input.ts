// 边界输入一律当作 unknown 解析，校验后才转为领域值；不以类型断言替代校验。
import { isLocalDate, isLocalTime, isTimeZone } from '../../../../packages/shared/src/dates.ts';
import { DomainError, invalid } from '../domain/errors.ts';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

export function ensureJson(value: unknown): Json {
  if (value === null || typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(ensureJson);
  if (typeof value === 'object') {
    const result: JsonObject = {};
    for (const [key, entry] of Object.entries(value)) result[key] = ensureJson(entry);
    return result;
  }
  throw new DomainError(400, 'invalid_json', '请求体不是有效的 JSON。');
}

export function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 只接受已知字段；未知字段返回 422，避免拼写错误被静默忽略。 */
export class Fields {
  private readonly body: JsonObject;

  constructor(body: unknown, allowed: readonly string[]) {
    if (!isObject(body)) throw new DomainError(400, 'invalid_body', '请求体必须是 JSON 对象。');
    const unknown = Object.keys(body).filter(key => !allowed.includes(key));
    if (unknown.length > 0) throw invalid(`不支持的字段：${unknown.join('、')}。`, 'unknown_field');
    this.body = body;
  }

  has(key: string): boolean {
    return Object.hasOwn(this.body, key);
  }

  count(): number {
    return Object.keys(this.body).length;
  }

  text(key: string, max: number): string {
    const value = this.body[key];
    if (typeof value !== 'string' || value.trim() === '') throw invalid(`${key} 不能为空。`);
    if (value.length > max) throw invalid(`${key} 不能超过 ${max} 个字符。`);
    return value.trim();
  }

  optionalText(key: string, max: number): string | undefined {
    return this.has(key) ? this.text(key, max) : undefined;
  }

  id(key: string): string | null {
    const value = this.body[key];
    if (value === null) return null;
    if (typeof value !== 'string' || value === '') throw invalid(`${key} 必须是 ID 或 null。`);
    return value;
  }

  date(key: string): string | null {
    const value = this.body[key];
    if (value === null) return null;
    if (!isLocalDate(value)) throw invalid(`${key} 必须是 YYYY-MM-DD 日期或 null。`);
    return value;
  }

  requiredDate(key: string): string {
    const value = this.date(key);
    if (value === null) throw invalid(`${key} 不能为空。`);
    return value;
  }

  time(key: string): string | null {
    const value = this.body[key];
    if (value === null || value === undefined) return null;
    if (!isLocalTime(value)) throw invalid(`${key} 必须是 HH:mm 或 null。`);
    return value;
  }

  timeZone(key: string): string {
    const value = this.body[key];
    if (!isTimeZone(value)) throw invalid(`${key} 必须是 IANA 时区。`);
    return value;
  }

  revision(key: string): number {
    const value = this.body[key];
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) throw invalid(`${key} 必须是正整数。`);
    return value;
  }

  bool(key: string): boolean {
    const value = this.body[key];
    if (typeof value !== 'boolean') throw invalid(`${key} 必须是布尔值。`);
    return value;
  }

  textList(key: string, maxItems: number, maxLength: number): string[] {
    const value = this.body[key];
    if (!Array.isArray(value)) throw invalid(`${key} 必须是字符串数组。`);
    if (value.length > maxItems) throw invalid(`${key} 不能超过 ${maxItems} 项。`);
    return value.map((item, index) => {
      if (typeof item !== 'string') throw invalid(`${key}[${index}] 必须是字符串。`);
      const trimmed = item.trim();
      if (trimmed === '') throw invalid(`${key}[${index}] 不能为空。`);
      if (trimmed.length > maxLength) throw invalid(`${key}[${index}] 不能超过 ${maxLength} 个字符。`);
      return trimmed;
    });
  }

  oneOf<T extends string>(key: string, options: readonly T[], fallback?: T): T {
    const value = this.body[key];
    if (value === undefined && fallback !== undefined) return fallback;
    const match = options.find(option => option === value);
    if (match === undefined) throw invalid(`${key} 必须是 ${options.join(' / ')}。`);
    return match;
  }

  raw(key: string): Json | undefined {
    return this.body[key];
  }
}

/** 查询参数的同类校验。 */
export class Query {
  private readonly params: URLSearchParams;

  constructor(params: URLSearchParams) {
    this.params = params;
  }

  optional(key: string): string | undefined {
    const value = this.params.get(key);
    return value === null || value === '' ? undefined : value;
  }

  date(key: string): string {
    const value = this.params.get(key);
    if (!isLocalDate(value)) throw invalid(`查询参数 ${key} 必须是 YYYY-MM-DD 日期。`);
    return value;
  }

  optionalDate(key: string): string | undefined {
    return this.params.has(key) ? this.date(key) : undefined;
  }

  timeZone(key: string): string {
    const value = this.params.get(key);
    if (!isTimeZone(value)) throw invalid(`查询参数 ${key} 必须是 IANA 时区。`);
    return value;
  }

  oneOf<T extends string>(key: string, options: readonly T[]): T | undefined {
    const value = this.params.get(key);
    if (value === null) return undefined;
    const match = options.find(option => option === value);
    if (match === undefined) throw invalid(`查询参数 ${key} 必须是 ${options.join(' / ')}。`);
    return match;
  }

  bool(key: string): boolean | undefined {
    const value = this.params.get(key);
    if (value === null) return undefined;
    if (value !== 'true' && value !== 'false') throw invalid(`查询参数 ${key} 必须是 true 或 false。`);
    return value === 'true';
  }

  limit(): number {
    const value = this.params.get('limit');
    if (value === null) return 50;
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) throw invalid('limit 必须是 1 到 100 的整数。');
    return parsed;
  }
}
