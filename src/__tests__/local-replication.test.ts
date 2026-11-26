import fs from "node:fs/promises";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDatabase } from "../state/database.js";
import {
  createLocalProject,
  linkLocalProjectArtifact,
  parseUsdMicros,
  recordLocalLedgerEntry,
  updateLocalProjectStatus,
} from "../local-economy.js";
import {
  checkReplicationEligibility,
  delegateChildAgentTask,
  ensureLocalReplicationSchema,
  executeLocalReplicationTool,
  getChildAgent,
  listChildAgents,
  MAX_ACTIVE_CHILDREN,
  MAX_CHILD_STEPS,
  pauseChildAgent,
  resumeChildAgent,
  runChildAgentStep,
  spawnChildAgent,
  terminateChildAgent,
} from "../local-replication.js";

const scratch: string[] = [];
const databases: ReturnType<typeof createDatabase>[] = [];
afterEach(async () => {
  for (const db of databases.splice(0)) db.close();
  for (const directory of scratch.splice(0)) await fs.rm(directory, { recursive: true, force: true });
});
function setup() {
  const root = fsSync.mkdtempSync(path.join(os.tmpdir(), "automaton-replication-test-"));
  scratch.push(root);
  const db = createDatabase(path.join(root, "state.db"));
  databases.push(db);
  const workspace = path.join(root, "workspace");
  fsSync.mkdirSync(workspace);
  ensureLocalReplicationSchema(db.raw);
  return { root, workspace, db };
}
async function recordVerifiedProfit(db: ReturnType<typeof createDatabase>['raw'], workspace: string, amount = "10") {
  const project = createLocalProject(db, { title: "Verified product", description: "A reviewed digital product with a linked artifact." });
  const file = path.join(workspace, "verified-product.md");
  await fs.writeFile(file, "reviewed result", "utf8");
  await linkLocalProjectArtifact(db, project.id, "verified-product.md", workspace);
  updateLocalProjectStatus(db, project.id, "published");
  recordLocalLedgerEntry(db, { projectId: project.id, type: "revenue", amountMicros: parseUsdMicros(amount), note: "Manually recorded confirmed receipt" });
  return project;
}
const newAgent = (budgetUsd = "1") => ({ name: "Research child", specialization: "Market evidence", systemPrompt: "Collect concise public-market signals for the assigned topic.", budgetUsd });

describe("SQLite-gated local replication and child lifecycle", () => {
  it("blocks replication without a published artifact-backed profitable project", async () => {
    const { db, workspace } = setup();
    expect(checkReplicationEligibility(db.raw)).toMatchObject({ eligible: false, netProfitMicros: 0 });
    const idea = createLocalProject(db.raw, { title: "Idea", description: "Not completed yet." });
    recordLocalLedgerEntry(db.raw, { projectId: idea.id, type: "revenue", amountMicros: parseUsdMicros("5"), note: "Receipt without verified publication" });
    expect(checkReplicationEligibility(db.raw)).toMatchObject({ eligible: false });
    await expect(spawnChildAgent(db.raw, workspace, newAgent())).rejects.toThrow(/Blocked/);
    expect(listChildAgents(db.raw)).toHaveLength(0);
  });

  it("requires positive profit on a published artifact and positive aggregate net profit", async () => {
    const { db, workspace } = setup();
    const loss = createLocalProject(db.raw, { title: "Loss", description: "Published but not profitable." });
    await fs.writeFile(path.join(workspace, "loss.md"), "artifact");
    await linkLocalProjectArtifact(db.raw, loss.id, "loss.md", workspace);
    updateLocalProjectStatus(db.raw, loss.id, "published");
    recordLocalLedgerEntry(db.raw, { projectId: loss.id, type: "api_cost", amountMicros: parseUsdMicros("1"), note: "Recorded costs" });
    expect(checkReplicationEligibility(db.raw).eligible).toBe(false);
    await expect(spawnChildAgent(db.raw, workspace, newAgent())).rejects.toThrow(/Blocked/);

    const profitable = await recordVerifiedProfit(db.raw, workspace, "3");
    recordLocalLedgerEntry(db.raw, { projectId: profitable.id, type: "other_cost", amountMicros: parseUsdMicros("5"), note: "Aggregate losses exceed the receipt" });
    expect(checkReplicationEligibility(db.raw)).toMatchObject({ eligible: false, netProfitMicros: -3_000_000 });
  });

  it("opens the gate only from saved ledger values and allocates an isolated non-recursive child", async () => {
    const { db, workspace } = setup();
    const project = await recordVerifiedProfit(db.raw, workspace, "12");
    recordLocalLedgerEntry(db.raw, { projectId: project.id, type: "api_cost", amountMicros: parseUsdMicros("2"), note: "Recorded provider estimate" });
    expect(checkReplicationEligibility(db.raw)).toMatchObject({ eligible: true, qualifyingProjectId: project.id, netProfitMicros: 10_000_000, availableBudgetMicros: 10_000_000 });
    const child = await spawnChildAgent(db.raw, workspace, newAgent("2.5"));
    expect(child).toMatchObject({ name: "Research child", specialization: "Market evidence", budgetMicros: 2_500_000, canReplicate: false, status: "active", workspacePath: `agents/${child.id}` });
    expect(child.systemPrompt).toContain("cannot create, spawn, or replicate agents");
    await expect(fs.readFile(path.join(workspace, child.workspacePath, "AGENT.md"), "utf8")).resolves.toContain("Can replicate: false");
    expect(checkReplicationEligibility(db.raw).availableBudgetMicros).toBe(7_500_000);
    expect(() => db.raw.prepare("UPDATE local_child_agents SET can_replicate=1 WHERE id=?").run(child.id)).toThrow();
    expect(getChildAgent(db.raw, child.id)?.canReplicate).toBe(false);
  });

  it("rejects an oversized child budget and never trusts a model-supplied success value", async () => {
    const { db, workspace } = setup();
    await recordVerifiedProfit(db.raw, workspace, "1");
    await expect(spawnChildAgent(db.raw, workspace, newAgent("1.000001"))).rejects.toThrow(/uncommitted positive ledger profit/);
    const result = await executeLocalReplicationTool("child_agent_spawn", JSON.stringify({ ...newAgent("2"), netProfit: 999_999_999 }), db.raw, workspace);
    expect(result).toMatch(/refused|failed safely/i);
    expect(listChildAgents(db.raw)).toHaveLength(0);
  });

  it("enforces three active children, resumes within the cap, and releases a terminated reservation", async () => {
    const { db, workspace } = setup();
    await recordVerifiedProfit(db.raw, workspace, "20");
    const children = [];
    for (let i = 0; i < MAX_ACTIVE_CHILDREN; i++) children.push(await spawnChildAgent(db.raw, workspace, { ...newAgent("1"), name: `Child ${i + 1}` }));
    expect(listChildAgents(db.raw).filter((agent) => agent.status === "active")).toHaveLength(3);
    await expect(spawnChildAgent(db.raw, workspace, newAgent())).rejects.toThrow(/hard limit|maximum three/i);
    pauseChildAgent(db.raw, children[0]!.id);
    const fourth = await spawnChildAgent(db.raw, workspace, newAgent("1"));
    expect(listChildAgents(db.raw).filter((agent) => agent.status === "active")).toHaveLength(3);
    expect(() => resumeChildAgent(db.raw, children[0]!.id)).toThrow(/hard limit of 3/);
    terminateChildAgent(db.raw, fourth.id);
    expect(resumeChildAgent(db.raw, children[0]!.id).status).toBe("active");
    expect(listChildAgents(db.raw).filter((agent) => agent.status === "active")).toHaveLength(MAX_ACTIVE_CHILDREN);
    expect(checkReplicationEligibility(db.raw).availableBudgetMicros).toBe(17_000_000);
  });

  it("delegates bounded tasks and writes each result only in its own workspace", async () => {
    const { db, workspace } = setup();
    await recordVerifiedProfit(db.raw, workspace, "10");
    const agent = await spawnChildAgent(db.raw, workspace, newAgent("2"));
    const task = delegateChildAgentTask(db.raw, agent.id, "Summarize three market signals.");
    expect(task).toMatchObject({ agentId: agent.id, status: "queued", description: "Summarize three market signals." });
    const step = await runChildAgentStep(db.raw, workspace, agent.id, task.id, "- Signal A\n- Signal B\n- Signal C");
    expect(step.task.status).toBe("completed");
    expect(step.artifact).toBe(`workspace/agents/${agent.id}/steps/${task.id}.md`);
    await expect(fs.readFile(path.join(workspace, agent.workspacePath, "steps", `${task.id}.md`), "utf8")).resolves.toContain("Signal C");
    expect(getChildAgent(db.raw, agent.id)?.stepsCompleted).toBe(1);
    await expect(runChildAgentStep(db.raw, workspace, agent.id, task.id, "replay")).rejects.toThrow(/not queued/);
  });

  it("caps each child's lifetime at five delegated work steps", async () => {
    const { db, workspace } = setup();
    await recordVerifiedProfit(db.raw, workspace, "10");
    const agent = await spawnChildAgent(db.raw, workspace, newAgent("1"));
    for (let index = 0; index < MAX_CHILD_STEPS; index++) {
      const task = delegateChildAgentTask(db.raw, agent.id, `Bounded step ${index + 1}`);
      await runChildAgentStep(db.raw, workspace, agent.id, task.id, `Local inert result ${index + 1}`);
    }
    expect(getChildAgent(db.raw, agent.id)?.stepsCompleted).toBe(MAX_CHILD_STEPS);
    expect(() => delegateChildAgentTask(db.raw, agent.id, "One step too many")).toThrow(/hard limit/);
  });

  it("supports pause/terminate without deleting artifacts and refuses work for non-active agents", async () => {
    const { db, workspace } = setup();
    await recordVerifiedProfit(db.raw, workspace, "10");
    const agent = await spawnChildAgent(db.raw, workspace, newAgent("1"));
    const task = delegateChildAgentTask(db.raw, agent.id, "Write a tiny note.");
    expect(pauseChildAgent(db.raw, agent.id).status).toBe("paused");
    await expect(runChildAgentStep(db.raw, workspace, agent.id, task.id, "nope")).rejects.toThrow(/active child/);
    expect(terminateChildAgent(db.raw, agent.id).status).toBe("terminated");
    await expect(fs.stat(path.join(workspace, agent.workspacePath, "AGENT.md"))).resolves.toBeDefined();
    expect(() => resumeChildAgent(db.raw, agent.id)).toThrow(/terminated/);
  });

  it("refuses a symlinked agents directory and does not write outside the workspace", async () => {
    const { db, workspace, root } = setup();
    await recordVerifiedProfit(db.raw, workspace, "10");
    const outside = path.join(root, "outside");
    await fs.mkdir(outside);
    await fs.rm(path.join(workspace, "agents"), { recursive: true, force: true });
    fsSync.symlinkSync(outside, path.join(workspace, "agents"), "junction");
    await expect(spawnChildAgent(db.raw, workspace, newAgent("1"))).rejects.toThrow(/safely create/);
    expect(await fs.readdir(outside)).toEqual([]);
    expect(listChildAgents(db.raw).every((agent) => agent.status === "terminated")).toBe(true);
  });
});
