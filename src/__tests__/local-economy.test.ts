import fs from "node:fs/promises";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDatabase } from "../state/database.js";
import {
  createLocalProject,
  ensureLocalEconomySchema,
  executeLocalEconomyTool,
  finalizeLocalGoalProject,
  getLocalProject,
  getLocalProjectBalance,
  getLocalTotalBalance,
  getProjectForLocalGoal,
  linkLocalProjectArtifact,
  parseUsdMicros,
  recordEstimatedLocalApiCostForGoal,
  recordLocalLedgerEntry,
  updateLocalProjectStatus,
} from "../local-economy.js";
import type { LocalLedgerType, LocalProjectStatus } from "../local-economy.js";

type TestDatabase = ReturnType<typeof createDatabase> & { dbPath: string };
const scratch: string[] = [];
const databases: TestDatabase[] = [];

afterEach(async () => {
  for (const database of databases.splice(0)) database.close();
  for (const dir of scratch.splice(0)) await fs.rm(dir, { recursive: true, force: true });
});

function openDb() {
  const dir = fsSync.mkdtempSync(path.join(os.tmpdir(), "automaton-economy-test-"));
  scratch.push(dir);
  const dbPath = path.join(dir, "state.db");
  const database = Object.assign(createDatabase(dbPath), { dbPath });
  databases.push(database);
  return database;
}

function project(db: ReturnType<typeof openDb>["raw"], title = "Local product") {
  return createLocalProject(db, { title, description: "A locally tracked digital product." });
}

describe("local SQLite project and accounting ledger", () => {
  it("creates projects with a default status and persists their fields across reopen", () => {
    const first = openDb();
    ensureLocalEconomySchema(first.raw);
    const created = project(first.raw, "Research template");
    expect(created).toMatchObject({ title: "Research template", description: "A locally tracked digital product.", status: "idea", artifacts: [] });
    first.close();
    databases.splice(databases.indexOf(first), 1);

    const reopened = Object.assign(createDatabase(first.dbPath), { dbPath: first.dbPath });
    databases.push(reopened);
    expect(getLocalProject(reopened.raw, created.id)).toMatchObject({ id: created.id, title: "Research template", status: "idea", artifacts: [] });
  });

  it("updates only valid project statuses and rejects unknown projects", () => {
    const db = openDb();
    const created = project(db.raw);
    updateLocalProjectStatus(db.raw, created.id, "in_progress");
    expect(getLocalProject(db.raw, created.id)?.status).toBe("in_progress");
    updateLocalProjectStatus(db.raw, created.id, "ready_for_review");
    expect(getLocalProject(db.raw, created.id)?.status).toBe("ready_for_review");
    updateLocalProjectStatus(db.raw, created.id, "published");
    expect(getLocalProject(db.raw, created.id)?.status).toBe("published");
    expect(() => updateLocalProjectStatus(db.raw, "missing", "idea")).toThrow(/does not exist/);
    expect(() => updateLocalProjectStatus(db.raw, created.id, "invalid" as LocalProjectStatus)).toThrow(/invalid/);
  });

  it("calculates per-project net profit and all-project totals from persisted ledger entries", () => {
    const db = openDb();
    const first = project(db.raw, "First");
    const second = project(db.raw, "Second");
    recordLocalLedgerEntry(db.raw, { projectId: first.id, type: "revenue", amountMicros: parseUsdMicros("10.25"), note: "Externally confirmed sale" });
    recordLocalLedgerEntry(db.raw, { projectId: first.id, type: "api_cost", amountMicros: parseUsdMicros("1.25"), note: "Provider estimate", estimated: true });
    recordLocalLedgerEntry(db.raw, { projectId: first.id, type: "other_cost", amountMicros: parseUsdMicros("2"), note: "Domain expense" });
    recordLocalLedgerEntry(db.raw, { projectId: second.id, type: "revenue", amountMicros: parseUsdMicros("0.50"), note: "Recorded receipt" });
    recordLocalLedgerEntry(db.raw, { projectId: second.id, type: "other_cost", amountMicros: parseUsdMicros("0.75"), note: "Other expense" });

    expect(getLocalProjectBalance(db.raw, first.id)).toEqual({ revenueMicros: 10_250_000, apiCostMicros: 1_250_000, otherCostMicros: 2_000_000, totalCostMicros: 3_250_000, netProfitMicros: 7_000_000, currency: "USD" });
    expect(getLocalTotalBalance(db.raw)).toEqual({ revenueMicros: 10_750_000, apiCostMicros: 1_250_000, otherCostMicros: 2_750_000, totalCostMicros: 4_000_000, netProfitMicros: 6_750_000, currency: "USD" });
  });

  it("starts with zero balances and derives economic claims only from ledger rows", async () => {
    const db = openDb();
    const created = project(db.raw);
    expect(getLocalProjectBalance(db.raw, created.id).netProfitMicros).toBe(0);
    const balance = await executeLocalEconomyTool("project_balance", JSON.stringify({ project_id: created.id }), db.raw, os.tmpdir());
    expect(JSON.parse(balance)).toMatchObject({ projectId: created.id, revenueMicros: 0, totalCostMicros: 0, netProfitMicros: 0 });
    const total = await executeLocalEconomyTool("economy_total_balance", "{}", db.raw, os.tmpdir());
    expect(JSON.parse(total)).toMatchObject({ revenueMicros: 0, totalCostMicros: 0, netProfitMicros: 0 });
  });

  it("rejects invalid ledger amounts, types, notes, and project references", () => {
    const db = openDb();
    const created = project(db.raw);
    const input = { projectId: created.id, type: "revenue" as LocalLedgerType, amountMicros: 100, note: "receipt" };
    for (const amountMicros of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => recordLocalLedgerEntry(db.raw, { ...input, amountMicros })).toThrow(/amount/);
    }
    expect(() => recordLocalLedgerEntry(db.raw, { ...input, type: "unsupported" as LocalLedgerType })).toThrow(/type/);
    expect(() => recordLocalLedgerEntry(db.raw, { ...input, note: "  " })).toThrow(/note/);
    expect(() => recordLocalLedgerEntry(db.raw, { ...input, projectId: "missing" })).toThrow(/does not exist/);
  });

  it("parses decimal USD exactly to micro-USD and rejects ambiguous or excessive precision", () => {
    expect(parseUsdMicros("0.000001")).toBe(1);
    expect(parseUsdMicros("12.34")).toBe(12_340_000);
    expect(parseUsdMicros("100")).toBe(100_000_000);
    for (const value of ["0", "-1", "01.00", "1.0000001", "1e3", "NaN", "", "1."]) {
      expect(() => parseUsdMicros(value)).toThrow();
    }
  });

  it("links only existing relative workspace artifacts and refuses path escapes", async () => {
    const db = openDb();
    const created = project(db.raw);
    const workspace = path.join(scratch[scratch.length - 1]!, "workspace");
    await fs.mkdir(workspace);
    await fs.writeFile(path.join(workspace, "deliverable.md"), "reviewable artifact", "utf8");
    expect(await linkLocalProjectArtifact(db.raw, created.id, "deliverable.md", workspace)).toBe("deliverable.md");
    expect(getLocalProject(db.raw, created.id)?.artifacts).toContain("deliverable.md");
    await expect(linkLocalProjectArtifact(db.raw, created.id, "../outside.txt", workspace)).rejects.toThrow(/unsafe|relative/i);
    await expect(linkLocalProjectArtifact(db.raw, created.id, path.join(workspace, "deliverable.md"), workspace)).rejects.toThrow(/relative/i);
    await expect(linkLocalProjectArtifact(db.raw, created.id, "missing.md", workspace)).rejects.toThrow(/does not exist/);
  });

  it("associates goals with projects and records estimated API spend only in the ledger", () => {
    const db = openDb();
    const created = project(db.raw);
    db.raw.prepare("INSERT INTO local_economy_goal_projects (goal_id, project_id) VALUES (?, ?)").run("goal-1", created.id);
    expect(getProjectForLocalGoal(db.raw, "goal-1")).toBe(created.id);
    const entryId = recordEstimatedLocalApiCostForGoal(db.raw, "goal-1", 0.125);
    expect(entryId).toEqual(expect.any(String));
    expect(getLocalProjectBalance(db.raw, created.id)).toMatchObject({ apiCostMicros: 125_000, netProfitMicros: -125_000 });
    expect(recordEstimatedLocalApiCostForGoal(db.raw, "unknown-goal", 2)).toBeUndefined();
  });

  it("marks a goal project ready for review only when it has a linked artifact", async () => {
    const db = openDb();
    const created = project(db.raw);
    db.raw.prepare("INSERT INTO local_economy_goal_projects (goal_id, project_id) VALUES (?, ?)").run("goal-review", created.id);
    finalizeLocalGoalProject(db.raw, "goal-review");
    expect(getLocalProject(db.raw, created.id)?.status).toBe("idea");
    const workspace = path.join(scratch[scratch.length - 1]!, "workspace");
    await fs.mkdir(workspace);
    await fs.writeFile(path.join(workspace, "product.txt"), "ready", "utf8");
    await linkLocalProjectArtifact(db.raw, created.id, "product.txt", workspace);
    finalizeLocalGoalProject(db.raw, "goal-review");
    expect(getLocalProject(db.raw, created.id)?.status).toBe("ready_for_review");
  });

  it("restricts agent status and project scope and never exposes a revenue-write tool", async () => {
    const db = openDb();
    const first = project(db.raw, "First");
    const second = project(db.raw, "Second");
    db.raw.prepare("INSERT INTO local_economy_goal_projects (goal_id, project_id) VALUES (?, ?)").run("goal-scope", first.id);
    const published = await executeLocalEconomyTool("project_set_status", JSON.stringify({ project_id: first.id, status: "published" }), db.raw, os.tmpdir(), "goal-scope");
    expect(published).toMatch(/publishing is manual|limited to/i);
    const crossProject = await executeLocalEconomyTool("project_balance", JSON.stringify({ project_id: second.id }), db.raw, os.tmpdir(), "goal-scope");
    expect(crossProject).toMatch(/not linked/i);
    const revenueWrite = await executeLocalEconomyTool("ledger_record_revenue", JSON.stringify({ project_id: first.id, amount: "99" }), db.raw, os.tmpdir(), "goal-scope");
    expect(revenueWrite).toMatch(/not available/i);
    expect(getLocalProject(db.raw, first.id)?.status).toBe("idea");
  });
});
