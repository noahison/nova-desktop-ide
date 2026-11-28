/** A typed view of an unknown thrown value. No `any`, and non-errors stay intact via `cause`. */
export interface CaughtError {
  message: string;
  name: string;
  stack?: string;
  status?: number;
  code?: string;
  stdout: string;
  stderr: string;
  cause: unknown;
}

function recordOf(error: unknown): Record<string, unknown> {
  return error !== null && typeof error === "object" ? error as Record<string, unknown> : {};
}

function text(value: unknown): string {
  return value == null ? "" : String(value);
}

export function caught(error: unknown): CaughtError {
  const record = recordOf(error);
  const message = error instanceof Error
    ? error.message
    : typeof record.message === "string" ? record.message : String(error);
  return {
    message,
    name: error instanceof Error ? error.name : typeof record.name === "string" ? record.name : "",
    stack: error instanceof Error ? error.stack : typeof record.stack === "string" ? record.stack : undefined,
    status: typeof record.status === "number" ? record.status : undefined,
    code: typeof record.code === "string" ? record.code : undefined,
    stdout: text(record.stdout),
    stderr: text(record.stderr),
    cause: error,
  };
}

/** Shape expected by the sandbox topup path, without pretending every throw is an Error. */
export function asTopupError(error: unknown): Error & { status?: number; responseText?: string } {
  const view = caught(error);
  const base = error instanceof Error ? error : new Error(view.message);
  return Object.assign(base, { status: view.status, responseText: view.stderr || undefined });
}

export function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(caught(error).message);
}
