import path from "node:path";
import { describe, expect, it } from "vitest";
import { chooseUserDataDir, type UserDataProbe } from "../../electron/user-data-dir.js";
import { LEGACY_PRODUCT_NAME, PRODUCT_NAME } from "../../electron/product.js";

function probe(files: Record<string, number | true>): UserDataProbe {
  return {
    exists(file: string) {
      return Object.keys(files).some((item) => item === file || item.startsWith(`${file}${path.sep}`));
    },
    mtime(file: string) {
      const value = files[file];
      return typeof value === "number" ? value : null;
    },
  };
}

describe("user data directory", () => {
  const appData = path.join("AppData", "Roaming");
  const legacy = path.join(appData, LEGACY_PRODUCT_NAME);
  const current = path.join(appData, PRODUCT_NAME);

  it("keeps an existing profile instead of opening an empty folder under the new name", () => {
    const choice = chooseUserDataDir(appData, probe({ [path.join(legacy, "state.db")]: 10 }));
    expect(choice).toEqual({ dir: legacy, explicit: true, reason: "legacy-kept" });
  });

  it("uses the newer of two profiles and does not require deleting the other", () => {
    const choice = chooseUserDataDir(appData, probe({
      [path.join(legacy, "state.db")]: 10,
      [path.join(current, "desktop-config.json")]: 20,
    }));
    expect(choice.dir).toBe(current);
    expect(choice.reason).toBe("newer-of-both");
    expect(choice.explicit).toBe(false);
  });

  it("starts fresh installs in the NOVA Desktop IDE folder", () => {
    const choice = chooseUserDataDir(appData, probe({}));
    expect(choice).toEqual({ dir: current, explicit: false, reason: "fresh" });
  });
});
