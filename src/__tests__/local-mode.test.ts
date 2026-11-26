import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { calculateExpression, loadProjectOpenAiEnv, LOCAL_SPEND_LIMIT_USD } from "../local-mode.js";

describe("local OpenAI mode helpers", () => {
  const originalEnv = { ...process.env };
  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("evaluates arithmetic with normal precedence and parentheses", () => {
    expect(calculateExpression("(2 + 3) * 4 - 6 / 2")).toBe(17);
    expect(calculateExpression("-2 * 3.5")).toBe(-7);
  });

  it("rejects executable or malformed input and division by zero", () => {
    expect(() => calculateExpression("process.exit(1)")).toThrow();
    expect(() => calculateExpression("1 / 0")).toThrow(/Division by zero/);
    expect(() => calculateExpression("2 + ")).toThrow();
  });

  it("loads only OPENAI variables and preserves process environment precedence", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "automaton-local-env-"));
    const file = path.join(dir, ".env");
    const keyName = "OPENAI_TEST_LOCAL_MODE_VALUE";
    const oldValue = process.env[keyName];
    const nonOpenAi = "AUTOMATON_TEST_LOCAL_MODE_VALUE";
    const oldNonOpenAi = process.env[nonOpenAi];
    delete process.env[keyName];
    delete process.env[nonOpenAi];
    fs.writeFileSync(file, `${keyName}=loaded\n${nonOpenAi}=ignored\n`);
    try {
      loadProjectOpenAiEnv(file);
      expect(process.env[keyName]).toBe("loaded");
      expect(process.env[nonOpenAi]).toBeUndefined();
      process.env[keyName] = "existing";
      fs.writeFileSync(file, `${keyName}=file-value\n`);
      loadProjectOpenAiEnv(file);
      expect(process.env[keyName]).toBe("existing");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
      if (oldValue === undefined) delete process.env[keyName];
      else process.env[keyName] = oldValue;
      if (oldNonOpenAi === undefined) delete process.env[nonOpenAi];
      else process.env[nonOpenAi] = oldNonOpenAi;
    }
  });

  it("fixes the requested local spend ceiling at five dollars", () => {
    expect(LOCAL_SPEND_LIMIT_USD).toBe(5);
  });
});
