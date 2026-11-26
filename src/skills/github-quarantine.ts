import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { parseSkillMd } from "./format.js";

// These downloads are data, not trusted instructions or executable plugins.
// The active skill loader never scans this separate directory.
const MAX_FILES = 200;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES = 12 * 1024 * 1024;
const MAX_SKILL_BYTES = 64 * 1024;
const MAX_API_BYTES = 2 * 1024 * 1024;
type Fetch = typeof fetch;
export class SkillInstallError extends Error { constructor(message: string) { super(message); this.name = "SkillInstallError"; } }
export type QuarantinedSkill = { name: string; repository: string; commit: string; status: "review_required"; enabled: false; directory: string; files: number; installedAt: string };

export function parseGithubRepository(input: string): { owner: string; repo: string; url: string } {
  let url: URL;
  try { url = new URL(input); } catch { throw new SkillInstallError("Ungültige GitHub-Repository-URL."); }
  if (url.protocol !== "https:" || url.hostname.toLowerCase() !== "github.com" || url.port || url.username || url.password || url.search || url.hash) throw new SkillInstallError("Nur öffentliche HTTPS-Repository-URLs auf github.com sind erlaubt.");
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length !== 2 || !/^\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+\/?$/.test(url.pathname)) throw new SkillInstallError("Bitte eine GitHub-Repository-URL ohne Unterpfad angeben.");
  const owner = parts[0]!; const repo = parts[1]!.replace(/\.git$/i, "");
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(owner) || !/^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/.test(repo) || repo.endsWith(".") || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(repo)) throw new SkillInstallError("Ungültiger Repository-Name.");
  return { owner, repo, url: `https://github.com/${owner}/${repo}` };
}

async function limitedFetch(url: string, limit: number, request: Fetch): Promise<Buffer> {
  let response: Response;
  try { response = await request(url, { headers: { "User-Agent": "Automaton-Desktop-Skills", "Accept": "application/vnd.github+json" }, redirect: "error", signal: AbortSignal.timeout(20_000) }); }
  catch { throw new SkillInstallError("GitHub konnte nicht sicher erreicht werden. Keine Weiterleitungen oder privaten Quellen erlaubt."); }
  if (!response.ok) throw new SkillInstallError(`GitHub-Download fehlgeschlagen (HTTP ${response.status}). Repository öffentlich und erreichbar?`);
  const length = Number(response.headers.get("content-length"));
  if (Number.isFinite(length) && length > limit) throw new SkillInstallError("GitHub-Antwort überschreitet das Größenlimit.");
  if (!response.body) throw new SkillInstallError("GitHub lieferte keine Daten.");
  const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let total = 0;
  try { while (true) { const { value, done } = await reader.read(); if (done) break; if (value) { total += value.length; if (total > limit) throw new SkillInstallError("GitHub-Antwort überschreitet das Größenlimit."); chunks.push(value); } } }
  finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks);
}
async function json(url: string, request: Fetch): Promise<any> {
  try { return JSON.parse((await limitedFetch(url, MAX_API_BYTES, request)).toString("utf8")); }
  catch (error) { if (error instanceof SkillInstallError) throw error; throw new SkillInstallError("Ungültige Antwort von GitHub."); }
}
function checkedPath(name: string): string[] {
  const parts = name.split("/");
  if (name.length > 200 || parts.length > 20 || parts.some(x => !x || x === "." || x === ".." || /[<>:"\\|?*\x00-\x1f]/.test(x) || /[ .]$/.test(x) || x.toLowerCase() === ".git" || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(x))) throw new SkillInstallError("Repository enthält einen unsicheren Dateipfad.");
  return parts;
}

/** Download a single pinned public repo snapshot into quarantine; never import, execute or activate it. */
export async function installGithubSkill(input: string, userDataDir: string, request: Fetch = fetch): Promise<QuarantinedSkill> {
  if (!path.isAbsolute(userDataDir)) throw new SkillInstallError("Absoluter App-Datenpfad erforderlich.");
  const ref = parseGithubRepository(input);
  const root = `https://api.github.com/repos/${ref.owner}/${ref.repo}`;
  const info = await json(root, request);
  if (info?.private !== false || typeof info.default_branch !== "string" || !info.default_branch || info.default_branch.length > 200) throw new SkillInstallError("Nur öffentliche GitHub-Repositories mit Standard-Branch sind erlaubt.");
  const commitData = await json(`${root}/commits/${encodeURIComponent(info.default_branch)}`, request);
  const commit = commitData?.sha; const treeSha = commitData?.commit?.tree?.sha;
  if (!/^[a-f0-9]{40}$/.test(commit) || !/^[a-f0-9]{40}$/.test(treeSha)) throw new SkillInstallError("GitHub lieferte keine gültige Commit-ID.");
  const tree = await json(`${root}/git/trees/${treeSha}?recursive=1`, request);
  if (tree?.truncated !== false || !Array.isArray(tree.tree)) throw new SkillInstallError("Repository-Dateiliste ist unvollständig.");
  const files: { path: string; size: number; sha: string; parts: string[] }[] = [];
  const seen = new Set<string>(); let total = 0;
  for (const item of tree.tree) {
    if (typeof item?.path !== "string") throw new SkillInstallError("Ungültiger Repository-Eintrag.");
    const parts = checkedPath(item.path); const key = parts.join("/").normalize("NFC").toLowerCase();
    if (seen.has(key)) throw new SkillInstallError("Repository enthält kollidierende Dateinamen."); seen.add(key);
    if (item.type === "tree" && item.mode === "040000") continue;
    if (item.type !== "blob" || !["100644", "100755"].includes(item.mode)) throw new SkillInstallError("Symbolische Links, Submodule oder besondere Dateien sind nicht erlaubt.");
    if (typeof item.sha !== "string" || !/^[a-f0-9]{40}$/.test(item.sha)) throw new SkillInstallError("Ungültige Git-Blob-ID.");
    if (!Number.isSafeInteger(item.size) || item.size < 0 || item.size > MAX_FILE_BYTES) throw new SkillInstallError("Eine Datei überschreitet das Größenlimit.");
    total += item.size; if (total > MAX_TOTAL_BYTES || files.length >= MAX_FILES) throw new SkillInstallError("Repository überschreitet das Größen- oder Dateilimit.");
    files.push({ path: item.path, size: item.size, sha: item.sha, parts });
  }
  const manifest = files.find(f => f.path === "SKILL.md");
  if (!manifest || manifest.size > MAX_SKILL_BYTES) throw new SkillInstallError("Ein gültiges SKILL.md im Repository-Hauptverzeichnis fehlt oder ist zu groß.");
  const rawUrl = (file: { parts: string[] }) => `https://raw.githubusercontent.com/${ref.owner}/${ref.repo}/${commit}/${file.parts.map(encodeURIComponent).join("/")}`;
  const skillBytes = await limitedFetch(rawUrl(manifest), MAX_SKILL_BYTES, request);
  const verifyBlob = (file: { size: number; sha: string }, bytes: Buffer) => {
    const digest = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
    if (bytes.length !== file.size || digest !== file.sha) throw new SkillInstallError("GitHub-Datei stimmt nicht mit dem Commit überein.");
  };
  verifyBlob(manifest, skillBytes);
  const content = skillBytes.toString("utf8"); const parsed = parseSkillMd(content, `/repo/${ref.repo}/SKILL.md`, "git");
  if (!parsed || !/^[A-Za-z0-9-]{1,64}$/.test(parsed.name) || !parsed.instructions.trim() || parsed.instructions.length > 10_000 || content.includes("\u0000")) throw new SkillInstallError("SKILL.md ist ungültig: Name oder Anweisungen fehlen bzw. sind zu lang.");
  const quarantine = path.join(userDataDir, "skill-quarantine"); await fs.mkdir(quarantine, { recursive: true, mode: 0o700 });
  const id = `${ref.owner.toLowerCase()}--${ref.repo.toLowerCase()}--${commit.slice(0, 12)}`;
  const target = path.join(quarantine, id); let targetOwned = false;
  try {
    try { await fs.mkdir(target, { mode: 0o700 }); targetOwned = true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new SkillInstallError("Dieser Repository-Commit liegt bereits zur Prüfung vor; vorhandene Dateien wurden nicht überschrieben."); throw error; }
    const payload = path.join(target, "repository"); await fs.mkdir(payload, { mode: 0o700 });
    for (let i = 0; i < files.length; i += 4) {
      const batch = await Promise.allSettled(files.slice(i, i + 4).map(async file => {
        const bytes = file.path === "SKILL.md" ? skillBytes : await limitedFetch(rawUrl(file), MAX_FILE_BYTES, request);
        verifyBlob(file, bytes);
        const destination = path.join(payload, ...file.parts); await fs.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
        await fs.writeFile(destination, bytes, { flag: "wx", mode: 0o600 });
      }));
      const failure = batch.find((item): item is PromiseRejectedResult => item.status === "rejected");
      if (failure) throw failure.reason;
    }
    const result: QuarantinedSkill = { name: parsed.name, repository: ref.url, commit, status: "review_required", enabled: false, directory: target, files: files.length, installedAt: new Date().toISOString() };
    await fs.writeFile(path.join(target, "automaton-review.json"), JSON.stringify(result, null, 2), { flag: "wx", mode: 0o600 });
    return result;
  } catch (error) { if (targetOwned) await fs.rm(target, { recursive: true, force: true }); throw error; }
}
