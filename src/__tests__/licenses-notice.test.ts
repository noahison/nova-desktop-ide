import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadLicenseNotice, parseLicenseNotice } from "../desktop/licenses-notice.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

describe("license notice", () => {
  it("reads the generated inventory and reports copyleft separately from dual licenses", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nova-licenses-"));
    dirs.push(dir);
    fs.writeFileSync(path.join(dir, "THIRD_PARTY_LICENSES.json"), JSON.stringify({
      product: "NOVA Desktop IDE",
      generated: "2026-12-12",
      counts: { backend: 2 },
      copyleft: [],
      dual: [{ name: "jszip", version: "3.10.2", license: "(MIT OR GPL-3.0-or-later)", source: "backend" }],
      unknown: [],
      bundled: [{ name: "llama.cpp", license: "MIT" }],
    }));
    const notice = loadLicenseNotice({ NOVA_APP_ROOT: dir });
    expect(notice.inventoryAvailable).toBe(true);
    expect(notice.copyleft).toEqual([]);
    expect(notice.dual[0]?.name).toBe("jszip");
    expect(notice.counts.backend).toBe(2);
    expect(parseLicenseNotice({ product: "other" })).toBeNull();
  });

  it("stays available when the inventory file is missing", () => {
    const notice = loadLicenseNotice({ NOVA_APP_ROOT: path.join(os.tmpdir(), "nova-missing-licenses") }, path.join(os.tmpdir(), "nova-missing-licenses", "dist", "desktop"));
    expect(notice.product).toBe("NOVA Desktop IDE");
    expect(notice.inventoryAvailable).toBe(false);
    expect(notice.copyleft).toEqual([]);
  });
});
