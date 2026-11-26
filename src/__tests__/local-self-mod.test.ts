import fs from "node:fs/promises";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDatabase } from "../state/database.js";
import {
  ensureLocalSelfModSchema,
  executeLocalSelfModTool,
  getSelfModProposal,
  isProtectedSelfModTarget,
  listSelfModProposals,
  MAX_SELF_MOD_PROPOSAL_BYTES,
  normalizeTargetPath,
  proposeSelfModification,
  PROTECTED_SELF_MOD_TARGETS,
  rejectSelfModificationProposal,
  validateSelfModificationProposal,
} from "../local-self-mod.js";

const scratch: string[] = [];
const databases: ReturnType<typeof createDatabase>[] = [];
afterEach(async () => {
  for (const db of databases.splice(0)) db.close();
  for (const directory of scratch.splice(0)) await fs.rm(directory, { recursive: true, force: true });
});
function setup() {
  const root = fsSync.mkdtempSync(path.join(os.tmpdir(), "automaton-self-mod-test-"));
  scratch.push(root);
  const db = createDatabase(path.join(root, "state.db"));
  databases.push(db);
  const workspace = path.join(root, "workspace");
  fsSync.mkdirSync(workspace);
  ensureLocalSelfModSchema(db.raw);
  return { root, workspace, db };
}
const proposalInput = (targetPath = "src/helper.ts", proposal = "// proposed helper text only\nexport const sample = true;") => ({
  title: "Small helper proposal",
  targetPath,
  summary: "A local improvement suggestion for review.",
  proposal,
});

describe("controlled, inert self-modification proposals", () => {
  it("stores proposal text only below workspace/proposals and logs proposed status", async () => {
    const { db, workspace, root } = setup();
    const target = path.join(root, "repo", "src", "local-economy.ts");
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, "protected original", "utf8");
    const record = await proposeSelfModification(db.raw, workspace, proposalInput());
    expect(record).toMatchObject({ title: "Small helper proposal", targetPath: "src/helper.ts", status: "proposed" });
    expect(record.proposalPath).toMatch(/^proposals\/[0-9a-f-]+\/proposal\.md$/i);
    await expect(fs.readFile(path.join(workspace, record.proposalPath), "utf8")).resolves.toContain("proposed helper text only");
    await expect(fs.readFile(target, "utf8")).resolves.toBe("protected original");
    expect(listSelfModProposals(db.raw).map((item) => item.id)).toContain(record.id);
  });

  it.each(PROTECTED_SELF_MOD_TARGETS)("rejects protected target %s and never edits it", async (targetPath) => {
    const { db, workspace, root } = setup();
    const protectedSentinel = path.join(root, "sentinel.txt");
    await fs.writeFile(protectedSentinel, "unchanged", "utf8");
    const record = await proposeSelfModification(db.raw, workspace, proposalInput(targetPath));
    expect(record.status).toBe("proposed");
    const reviewed = await validateSelfModificationProposal(db.raw, workspace, record.id);
    expect(reviewed.status).toBe("rejected");
    expect(reviewed.validationMessage).toMatch(/protected/i);
    await expect(fs.readFile(protectedSentinel, "utf8")).resolves.toBe("unchanged");
    expect(getSelfModProposal(db.raw, record.id)?.status).toBe("rejected");
  });

  it("matches protected names case-insensitively and normalizes Windows separators", () => {
    expect(isProtectedSelfModTarget("SRC\\LOCAL-ECONOMY.TS")).toBe(true);
    expect(isProtectedSelfModTarget("nested\\.env")).toBe(true);
    expect(isProtectedSelfModTarget(".env.local")).toBe(true);
    expect(isProtectedSelfModTarget("src/safe-helper.ts")).toBe(false);
    expect(normalizeTargetPath("src\\safe-helper.ts")).toBe("src/safe-helper.ts");
  });

  it("validates an allowed proposal envelope without applying or executing it", async () => {
    const { db, workspace, root } = setup();
    const existing = path.join(root, "repo", "src", "helper.ts");
    await fs.mkdir(path.dirname(existing), { recursive: true });
    await fs.writeFile(existing, "original target", "utf8");
    const record = await proposeSelfModification(db.raw, workspace, proposalInput("src/helper.ts", "throw new Error('not run');"));
    const validated = await validateSelfModificationProposal(db.raw, workspace, record.id);
    expect(validated.status).toBe("validated");
    expect(validated.validationMessage).toMatch(/never applied|No code was executed/);
    await expect(fs.readFile(existing, "utf8")).resolves.toBe("original target");
    expect(await executeLocalSelfModTool("self_mod_apply", JSON.stringify({ proposal_id: record.id }), db.raw, workspace)).toMatch(/not available/);
  });

  it("rejects traversal and absolute targets before storing a proposal", async () => {
    const { db, workspace } = setup();
    for (const target of ["../src/local-provider.ts", "src/../../.env", path.resolve("src/local-web.ts"), "C:\\repo\\src\\local-self-mod.ts"]) {
      await expect(proposeSelfModification(db.raw, workspace, proposalInput(target))).rejects.toThrow(/target|path/i);
    }
    expect(listSelfModProposals(db.raw)).toHaveLength(0);
  });

  it("rejects proposals if the workspace proposal area is symlinked outside", async () => {
    const { db, workspace, root } = setup();
    const outside = path.join(root, "outside");
    await fs.mkdir(outside);
    fsSync.symlinkSync(outside, path.join(workspace, "proposals"), "junction");
    const record = await proposeSelfModification(db.raw, workspace, proposalInput());
    expect(record.status).toBe("rejected");
    expect(record.validationMessage).toMatch(/could not be safely saved/);
    expect(await fs.readdir(outside)).toEqual([]);
  });

  it("rejects stale or tampered proposal artifacts during validation", async () => {
    const { db, workspace } = setup();
    const record = await proposeSelfModification(db.raw, workspace, proposalInput());
    await fs.writeFile(path.join(workspace, record.proposalPath), "tampered", "utf8");
    const reviewed = await validateSelfModificationProposal(db.raw, workspace, record.id);
    expect(reviewed.status).toBe("rejected");
    expect(reviewed.validationMessage).toMatch(/changed/i);
  });

  it("persists status changes in SQLite and supports explicit rejection", async () => {
    const { db, workspace, root } = setup();
    const record = await proposeSelfModification(db.raw, workspace, proposalInput());
    const rejected = rejectSelfModificationProposal(db.raw, record.id, "Not needed after review.");
    expect(rejected).toMatchObject({ status: "rejected", validationMessage: "Not needed after review." });
    db.close();
    databases.splice(databases.indexOf(db), 1);
    const reopened = createDatabase(path.join(root, "state.db"));
    databases.push(reopened);
    expect(getSelfModProposal(reopened.raw, record.id)?.status).toBe("rejected");
  });

  it("enforces proposal byte limits and records tool results without exposing an apply operation", async () => {
    const { db, workspace } = setup();
    await expect(proposeSelfModification(db.raw, workspace, proposalInput("src/helper.ts", "é".repeat(MAX_SELF_MOD_PROPOSAL_BYTES)))).rejects.toThrow(/65536 bytes/);
    const input = proposalInput();
    const toolResult = await executeLocalSelfModTool("self_mod_propose", JSON.stringify({
      title: input.title,
      target_path: input.targetPath,
      summary: input.summary,
      proposal: input.proposal,
      unexpected: "ignored",
    }), db.raw, workspace);
    expect(JSON.parse(toolResult)).toMatchObject({ status: "proposed", targetPath: "src/helper.ts" });
    expect(await executeLocalSelfModTool("self_mod_validate", JSON.stringify({ proposal_id: JSON.parse(toolResult).id }), db.raw, workspace)).toContain('"status":"validated"');
    expect(await executeLocalSelfModTool("self_mod_apply", "{}", db.raw, workspace)).toContain("not available");
  });
});
