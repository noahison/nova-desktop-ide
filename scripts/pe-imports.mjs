#!/usr/bin/env node
/**
 * Minimal PE32/PE32+ import-directory parser for packaging checks.
 * Returns imported DLL names (as listed in the PE).
 */
import fs from "node:fs";
import path from "node:path";

const SYSTEM_DLLS = new Set([
  "kernel32.dll",
  "user32.dll",
  "gdi32.dll",
  "advapi32.dll",
  "shell32.dll",
  "ole32.dll",
  "oleaut32.dll",
  "ntdll.dll",
  "ws2_32.dll",
  "setupapi.dll",
  "imm32.dll",
  "winmm.dll",
  "comdlg32.dll",
  "comctl32.dll",
  "shlwapi.dll",
  "version.dll",
  "bcrypt.dll",
  "crypt32.dll",
  "secur32.dll",
  "rpcrt4.dll",
  "msvcrt.dll",
  "ucrtbase.dll",
  "normaliz.dll",
  "dwmapi.dll",
  "uxtheme.dll",
  "dbghelp.dll",
  "psapi.dll",
  "iphlpapi.dll",
  "winhttp.dll",
  "wininet.dll",
  "cryptbase.dll",
  "sspicli.dll",
  "sechost.dll",
  "cfgmgr32.dll",
  "powrprof.dll",
  "profapi.dll",
  "kernelbase.dll",
]);

export function isWindowsSystemDll(name) {
  const lower = String(name || "").toLowerCase();
  if (!lower.endsWith(".dll")) return false;
  if (SYSTEM_DLLS.has(lower)) return true;
  if (lower.startsWith("api-ms-win-")) return true;
  if (lower.startsWith("ext-ms-")) return true;
  return false;
}

function rvaToOffset(sections, rva) {
  for (const section of sections) {
    const span = Math.max(section.virtualSize, section.sizeOfRawData);
    if (rva >= section.virtualAddress && rva < section.virtualAddress + span) {
      return section.pointerToRawData + (rva - section.virtualAddress);
    }
  }
  return null;
}

/** @returns {string[]} imported DLL basenames as stored in the PE */
export function listPeImportDlls(filePath) {
  const data = fs.readFileSync(filePath);
  if (data.length < 0x40 || data[0] !== 0x4d || data[1] !== 0x5a) {
    throw new Error(`not a PE image: ${filePath}`);
  }
  const eLfanew = data.readUInt32LE(0x3c);
  if (eLfanew + 24 >= data.length || data.toString("ascii", eLfanew, eLfanew + 4) !== "PE\0\0") {
    throw new Error(`invalid PE signature: ${filePath}`);
  }
  const numberOfSections = data.readUInt16LE(eLfanew + 6);
  const sizeOfOptionalHeader = data.readUInt16LE(eLfanew + 20);
  const optOff = eLfanew + 24;
  const magic = data.readUInt16LE(optOff);
  const pe32Plus = magic === 0x20b;
  if (!pe32Plus && magic !== 0x10b) throw new Error(`unsupported optional header magic ${magic}: ${filePath}`);
  const dataDirOff = optOff + (pe32Plus ? 112 : 96);
  const importRva = data.readUInt32LE(dataDirOff + 8);
  if (!importRva) return [];

  const sectionTable = optOff + sizeOfOptionalHeader;
  const sections = [];
  for (let i = 0; i < numberOfSections; i += 1) {
    const off = sectionTable + i * 40;
    sections.push({
      virtualSize: data.readUInt32LE(off + 8),
      virtualAddress: data.readUInt32LE(off + 12),
      sizeOfRawData: data.readUInt32LE(off + 16),
      pointerToRawData: data.readUInt32LE(off + 20),
    });
  }

  let offset = rvaToOffset(sections, importRva);
  if (offset == null) throw new Error(`import directory RVA not mapped: ${filePath}`);
  const dlls = [];
  while (offset + 20 <= data.length) {
    const originalFirstThunk = data.readUInt32LE(offset);
    const nameRva = data.readUInt32LE(offset + 12);
    const firstThunk = data.readUInt32LE(offset + 16);
    if (originalFirstThunk === 0 && nameRva === 0 && firstThunk === 0) break;
    const nameOff = rvaToOffset(sections, nameRva);
    if (nameOff != null) {
      let end = nameOff;
      while (end < data.length && data[end] !== 0) end += 1;
      dlls.push(data.toString("ascii", nameOff, end));
    }
    offset += 20;
  }
  return dlls;
}

/**
 * Walk PE imports from roots. Non-system DLLs must exist in `dir`.
 * @returns {{ missing: string[], resolved: string[], systemSkipped: string[] }}
 */
export function resolveBundledImports(dir, roots, { readdirSync = fs.readdirSync } = {}) {
  const entries = new Map();
  for (const name of readdirSync(dir)) entries.set(name.toLowerCase(), name);

  const missing = [];
  const resolved = new Set();
  const systemSkipped = new Set();
  const queue = [...roots];
  const seen = new Set();

  while (queue.length) {
    const rel = queue.pop();
    const key = String(rel).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const realName = entries.get(key);
    if (!realName) {
      missing.push(rel);
      continue;
    }
    const absolute = path.join(dir, realName);
    resolved.add(realName);
    let imports = [];
    try {
      imports = listPeImportDlls(absolute);
    } catch (error) {
      missing.push(`${realName} (unreadable PE: ${error instanceof Error ? error.message : error})`);
      continue;
    }
    for (const imported of imports) {
      if (isWindowsSystemDll(imported)) {
        systemSkipped.add(imported);
        continue;
      }
      queue.push(imported);
    }
  }

  return {
    missing: [...new Set(missing)],
    resolved: [...resolved].sort((a, b) => a.localeCompare(b)),
    systemSkipped: [...systemSkipped].sort((a, b) => a.localeCompare(b)),
  };
}
