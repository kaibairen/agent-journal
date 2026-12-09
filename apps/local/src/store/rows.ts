import type { Row } from './db.ts';

export function text(row: Row, key: string): string {
  const value = row[key];
  if (typeof value !== 'string') throw new TypeError(`列 ${key} 应为文本`);
  return value;
}

export function nullableText(row: Row, key: string): string | null {
  const value = row[key];
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw new TypeError(`列 ${key} 应为文本或 NULL`);
  return value;
}

export function integer(row: Row, key: string): number {
  const value = row[key];
  if (typeof value !== 'number' && typeof value !== 'bigint') throw new TypeError(`列 ${key} 应为整数`);
  return Number(value);
}

export function pick<T extends string>(row: Row, key: string, options: readonly T[]): T {
  const value = row[key];
  const match = options.find(option => option === value);
  if (match === undefined) throw new TypeError(`列 ${key} 的值不在允许范围内`);
  return match;
}

/** 分页游标对调用方不透明，内部只是最后一行的 seq。 */
export function encodeCursor(seq: number): string {
  return Buffer.from(JSON.stringify({ after: seq })).toString('base64url');
}

export function decodeCursor(cursor: string | undefined): number {
  if (cursor === undefined) return 0;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (typeof parsed === 'object' && parsed !== null && 'after' in parsed && Number.isInteger(parsed.after)) {
      return Number(parsed.after);
    }
  } catch {
    return -1;
  }
  return -1;
}
