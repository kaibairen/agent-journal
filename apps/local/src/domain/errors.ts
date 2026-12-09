/** 可直接映射为开放错误契约的业务异常。消息面向用户，不含内部细节。 */
export class DomainError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retryable: boolean;

  constructor(status: number, code: string, message: string, retryable = false) {
    super(message);
    this.name = 'DomainError';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

export const invalid = (message: string, code = 'invalid_argument'): DomainError => new DomainError(422, code, message);
export const notFound = (what: string): DomainError => new DomainError(404, 'not_found', `找不到${what}。`);
export const conflict = (code: string, message: string): DomainError => new DomainError(409, code, message);
