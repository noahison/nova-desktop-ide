export class ApiError extends Error {
  status: number
  body: unknown

  constructor(status: number, body: unknown) {
    const message =
      body && typeof body === 'object' && 'error' in body && typeof (body as { error: unknown }).error === 'string'
        ? (body as { error: string }).error
        : `Request failed (${status})`
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.body = body
  }

  get code(): string | undefined {
    if (!this.body || typeof this.body !== 'object' || !('code' in this.body)) return undefined
    const value = (this.body as { code?: unknown }).code
    return typeof value === 'string' ? value : undefined
  }
}
