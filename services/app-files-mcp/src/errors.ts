/**
 * One error type for every tool failure. `code` is the stable, machine-readable part of the
 * answer (`not_found`, `conflict`, `forbidden`, `build_failed`, ...); `message` is written so
 * an agent can act on it. Nothing that reaches a tool result ever carries a secret.
 */
export type ErrorCode =
  | 'invalid_request'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'build_failed'
  | 'precondition_failed'
  | 'rate_limited'
  | 'internal';

const STATUS: Record<ErrorCode, number> = {
  invalid_request: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  build_failed: 422,
  precondition_failed: 412,
  rate_limited: 429,
  internal: 500
};

export class McpError extends Error {
  readonly code: ErrorCode;
  readonly details: Record<string, unknown> | undefined;
  constructor(code: ErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'McpError';
    this.code = code;
    this.details = details;
  }
  get status(): number {
    return STATUS[this.code];
  }
  toJSON(): { code: ErrorCode; message: string; details?: Record<string, unknown> } {
    return this.details ? { code: this.code, message: this.message, details: this.details } : { code: this.code, message: this.message };
  }
}

export const notFound = (message: string, details?: Record<string, unknown>) => new McpError('not_found', message, details);
export const conflict = (message: string, details?: Record<string, unknown>) => new McpError('conflict', message, details);
export const forbidden = (message: string, details?: Record<string, unknown>) => new McpError('forbidden', message, details);
export const invalid = (message: string, details?: Record<string, unknown>) => new McpError('invalid_request', message, details);

/** Turns anything thrown into the one shape a tool result uses. Unknown errors stay generic. */
export function toErrorPayload(error: unknown): { code: ErrorCode; message: string; details?: Record<string, unknown> } {
  if (error instanceof McpError) return error.toJSON();
  return { code: 'internal', message: 'The request failed. Retry once, then report the failure; nothing was changed.' };
}
