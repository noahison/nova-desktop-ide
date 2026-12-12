import fs from "node:fs";
import path from "node:path";

export interface ManagedModelFile {
  id: string;
  label: string;
  kind: "gguf" | "colibri";
  path: string;
  bytes: number;
}

function inside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative.length > 0 && !relative.startsWith("..") && !path.isAbsolute(relative);
}

function directoryBytes(dir: string): number {
  let total = 0;
  const visit = (current: string) => {
    let names: string[] = [];
    try { names = fs.readdirSync(current); } catch { return; }
    for (const name of names) {
      const file = path.join(current, name);
      let stat: fs.Stats;
      try { stat = fs.statSync(file); } catch { continue; }
      if (stat.isDirectory()) visit(file);
      else if (stat.isFile()) total += stat.size;
    }
  };
  visit(dir);
  return total;
}

/** GGUF files and Colibri folders that live inside the models directory. */
export function listManagedModels(modelsDir: string): { root: string; files: ManagedModelFile[] } {
  const root = path.resolve(modelsDir);
  const files: ManagedModelFile[] = [];
  let names: string[] = [];
  try { names = fs.readdirSync(root); } catch { return { root, files }; }
  for (const name of names) {
    if (!name.toLowerCase().endsWith(".gguf") || name.includes("..")) continue;
    const file = path.join(root, name);
    try {
      const stat = fs.statSync(file);
      if (!stat.isFile() || !inside(root, file)) continue;
      files.push({ id: name, label: name.replace(/\.gguf$/i, ""), kind: "gguf", path: file, bytes: stat.size });
    } catch { /* skip */ }
  }
  const colibriRoot = path.join(root, "colibri");
  let folders: string[] = [];
  try { folders = fs.readdirSync(colibriRoot); } catch { folders = []; }
  for (const name of folders) {
    if (!/^[A-Za-z0-9._-]{1,80}$/.test(name)) continue;
    const dir = path.join(colibriRoot, name);
    try {
      if (!fs.statSync(dir).isDirectory() || !inside(root, dir)) continue;
      files.push({ id: `colibri:${name}`, label: name, kind: "colibri", path: dir, bytes: directoryBytes(dir) });
    } catch { /* skip */ }
  }
  files.sort((a, b) => b.bytes - a.bytes);
  return { root, files };
}

/** Deletes one managed model. Paths outside the models directory are refused. */
export function removeManagedModel(modelsDir: string, id: string): { ok: boolean; removedBytes: number; message: string } {
  const { root, files } = listManagedModels(modelsDir);
  const match = files.find((file) => file.id === id);
  if (!match || !inside(root, path.resolve(match.path))) {
    return { ok: false, removedBytes: 0, message: "Dieses Modell liegt nicht im lokalen Modellordner." };
  }
  try {
    fs.rmSync(match.path, { recursive: true, force: true });
    if (match.kind === "gguf") {
      fs.rmSync(`${match.path}.partial`, { force: true });
      fs.rmSync(`${match.path}.verified`, { force: true });
    }
    return { ok: true, removedBytes: match.bytes, message: "Modell gelöscht." };
  } catch {
    return { ok: false, removedBytes: 0, message: "Das Modell konnte nicht gelöscht werden." };
  }
}
