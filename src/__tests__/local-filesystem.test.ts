import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ChatCompletion, ChatCompletionTool } from "openai/resources/chat/completions";
import { executeLocalFilesystemTool } from "../local-filesystem.js";
import { LOCAL_WORKSPACE_TOOLS } from "../local-filesystem.js";
import { runLocalAutonomous } from "../local-autonomous.js";
import type { LocalProvider } from "../local-provider.js";

const scratch: string[] = [];
afterEach(() => {
  for (const dir of scratch.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});
function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "automaton-workspace-test-"));
  scratch.push(dir);
  return dir;
}
function textCompletion(content: string): ChatCompletion {
  return {
    id: "mock", object: "chat.completion", created: 1, model: "mock",
    choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content, refusal: null, annotations: [] } }],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  } as unknown as ChatCompletion;
}
function writeToolCompletion(): ChatCompletion {
  return {
    id: "mock-tool", object: "chat.completion", created: 1, model: "mock",
    choices: [{ index: 0, finish_reason: "tool_calls", message: {
      role: "assistant", content: null, refusal: null, annotations: [],
      tool_calls: [{ id: "write-1", type: "function", function: {
        name: "workspace_write", arguments: JSON.stringify({ path: "notes/result.txt", content: "persisted from autonomous loop" }),
      } }],
    } }],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  } as unknown as ChatCompletion;
}
const taskPlan = JSON.stringify({ tasks: [{ title: "Write note", description: "Save a result to workspace", dependsOn: [], priority: 50 }] });

describe("bounded local filesystem tools", () => {
  it("reads, writes, and lists files under the configured workspace", async () => {
    const root = path.join(tempDir(), "workspace");
    const write = await executeLocalFilesystemTool("workspace_write", JSON.stringify({ path: "notes/result.txt", content: "hello" }), root);
    expect(write).toContain("Wrote 5 UTF-8 bytes");
    await expect(fs.promises.readFile(path.join(root, "notes", "result.txt"), "utf8")).resolves.toBe("hello");
    await expect(executeLocalFilesystemTool("workspace_read", JSON.stringify({ path: "notes/result.txt" }), root)).resolves.toBe("hello");
    const listing = JSON.parse(await executeLocalFilesystemTool("workspace_list", JSON.stringify({ path: "notes" }), root)) as { entries: Array<{ name: string; type: string }> };
    expect(listing.entries).toContainEqual({ name: "result.txt", type: "file" });
  });

  it("rejects traversal and absolute paths without touching outside files", async () => {
    const base = tempDir();
    const root = path.join(base, "workspace");
    const outside = path.join(base, "secret.txt");
    fs.writeFileSync(outside, "unchanged");
    for (const candidate of ["../secret.txt", "dir/../../secret.txt", outside]) {
      const result = await executeLocalFilesystemTool("workspace_write", JSON.stringify({ path: candidate, content: "tamper" }), root);
      expect(result).toMatch(/^Workspace error:/);
    }
    expect(fs.readFileSync(outside, "utf8")).toBe("unchanged");
  });

  it("refuses symlink/junction traversal for reads, writes, and lists", async () => {
    const base = tempDir();
    const root = path.join(base, "workspace");
    const outside = path.join(base, "outside");
    fs.mkdirSync(root, { recursive: true });
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, "secret.txt"), "unchanged");
    fs.symlinkSync(outside, path.join(root, "linked"), "junction");
    for (const [tool, args] of [
      ["workspace_read", { path: "linked/secret.txt" }],
      ["workspace_write", { path: "linked/secret.txt", content: "tamper" }],
      ["workspace_list", { path: "linked" }],
    ] as const) {
      expect(await executeLocalFilesystemTool(tool, JSON.stringify(args), root)).toMatch(/^Workspace error:/);
    }
    expect(fs.readFileSync(path.join(outside, "secret.txt"), "utf8")).toBe("unchanged");
  });

  it("exposes workspace tools to the autonomous loop and executes only the bounded write", async () => {
    const base = tempDir();
    const root = path.join(base, "workspace");
    const dbPath = path.join(base, "state.db");
    let calls = 0;
    let workerTools: ChatCompletionTool[] = [];
    const provider: LocalProvider = {
      model: "mock/local",
      getMonthlyEstimate: () => 0,
      async complete(_messages, tools) {
        calls++;
        if (calls === 1) return { completion: textCompletion(taskPlan), promptTokenEstimate: 10, tokensChargedToRun: 15, estimatedMonthlySpendUsd: 0 };
        workerTools = tools;
        if (calls === 2) return { completion: writeToolCompletion(), promptTokenEstimate: 10, tokensChargedToRun: 15, estimatedMonthlySpendUsd: 0 };
        return { completion: textCompletion("Saved the requested note."), promptTokenEstimate: 10, tokensChargedToRun: 15, estimatedMonthlySpendUsd: 0 };
      },
    };
    const result = await runLocalAutonomous({ goal: "Save a result in the workspace", dbPath, workspaceRoot: root, provider, onLog: () => undefined });
    expect(result.status).toBe("completed");
    expect(workerTools.map((tool) => tool.function.name)).toEqual(expect.arrayContaining(LOCAL_WORKSPACE_TOOLS.map((tool) => tool.function.name)));
    expect(fs.readFileSync(path.join(root, "notes", "result.txt"), "utf8")).toBe("persisted from autonomous loop");
  });
});
