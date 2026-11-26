import { describe, expect, it } from "vitest";
import path from "node:path";
import { confineToWorkspace, formatExecResult } from "../agent/harnesses/harness-utils.js";

describe("shared harness utilities", () => {
  const root = path.resolve("workspace");

  it("confines paths to the workspace", () => {
    expect(confineToWorkspace("folder/file.txt", root)).toBe(path.join(root, "folder", "file.txt"));
    expect(confineToWorkspace("../outside.txt", root)).toEqual({
      error: `Blocked: path "../outside.txt" resolves outside workspace (${root})`,
    });
  });

  it("preserves output formatting and truncation limits", () => {
    expect(formatExecResult("", "")).toBe("(no output)");
    expect(formatExecResult("ok", "error")).toBe("stdout:\nok\nstderr:\nerror");
    expect(formatExecResult("x".repeat(16001), "")).toBe("x".repeat(16000) + "\n[TRUNCATED: 1 chars]");
    expect(formatExecResult("", "e".repeat(4001))).toBe("stdout:\n\nstderr:\n" + "e".repeat(4000) + "\n[TRUNCATED]");
  });
});
