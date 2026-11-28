/** Message of an `Error`, or an empty string; use as `errorText(error) || fallback`. */
export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "";
}
