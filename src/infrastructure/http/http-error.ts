/** A failure with a user-facing German message that the router turns into `{ error, ...extra }`. */
export class HttpError extends Error {
  constructor(readonly status: number, message: string, readonly extra: Readonly<Record<string, unknown>> = {}) {
    super(message);
    this.name = "HttpError";
  }

  body(): Record<string, unknown> {
    return { error: this.message, ...this.extra };
  }
}

export const badRequest = (message: string, extra?: Record<string, unknown>) => new HttpError(400, message, extra);
export const notFound = (message: string, extra?: Record<string, unknown>) => new HttpError(404, message, extra);
export const conflict = (message: string, extra?: Record<string, unknown>) => new HttpError(409, message, extra);
