export interface UpdateStatus {
  ok: boolean;
  current: string;
  latest: string | null;
  url: string | null;
  updateAvailable: boolean;
  error: string | null;
}

export function parseVersion(value: string): number[] {
  return value.trim().replace(/^v/i, "").split(".").map((part) => {
    const match = /^(\d+)/.exec(part);
    return match ? Number(match[1]) : 0;
  });
}

/** True when `latest` is a newer dotted version than `current`. */
export function isNewerVersion(latest: string, current: string): boolean {
  const next = parseVersion(latest);
  const have = parseVersion(current);
  const width = Math.max(next.length, have.length, 3);
  for (let index = 0; index < width; index += 1) {
    const a = next[index] ?? 0;
    const b = have[index] ?? 0;
    if (a > b) return true;
    if (a < b) return false;
  }
  return false;
}

/**
 * Non-blocking GitHub release lookup. Network and parse failures return
 * `ok: false` and never throw, including when the build is unsigned.
 */
export async function checkForUpdate(input: {
  current: string;
  repo?: string;
  fetchImpl?: typeof fetch;
}): Promise<UpdateStatus> {
  const current = input.current.trim() || "0.0.0";
  const repo = (input.repo || process.env.NOVA_UPDATE_REPO || "noahison/nova-desktop-ide").trim();
  const empty: UpdateStatus = { ok: false, current, latest: null, url: null, updateAvailable: false, error: null };
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return { ...empty, error: "Ungültiges Update-Repository." };
  try {
    const fetchImpl = input.fetchImpl ?? fetch;
    const response = await fetchImpl(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "NOVA-Desktop-IDE" },
      signal: AbortSignal.timeout(8_000),
    });
    if (response.status === 404) return { ...empty, ok: true, error: null };
    if (!response.ok) return { ...empty, error: `Update-Prüfung HTTP ${response.status}` };
    const body = await response.json() as { tag_name?: unknown; html_url?: unknown };
    const latest = typeof body.tag_name === "string" ? body.tag_name.trim() : "";
    const url = typeof body.html_url === "string" && /^https:\/\/github\.com\//.test(body.html_url) ? body.html_url : null;
    if (!latest) return { ...empty, ok: true };
    return { ok: true, current, latest, url, updateAvailable: isNewerVersion(latest, current), error: null };
  } catch {
    return { ...empty, error: "Update-Prüfung nicht erreichbar. Die App läuft weiter." };
  }
}
