#!/usr/bin/env node
import os from "node:os";
import path from "node:path";
import { createDatabase } from "./state/database.js";
import {
  ensureLocalEconomySchema,
  formatLocalBalance,
  getLocalProjectBalance,
  getLocalProject,
  getLocalTotalBalance,
  parseUsdMicros,
  recordLocalLedgerEntry,
  updateLocalProjectStatus,
} from "./local-economy.js";
import type { LocalLedgerType, LocalProjectStatus } from "./local-economy.js";

function usage(): string {
  return [
    "Manual local bookkeeping (no payment or network operation is performed):",
    "  npm run economy:cli -- balance [--project <id>]",
    "  npm run economy:cli -- record --project <id> --type <revenue|api_cost|other_cost> --amount <USD> --note <text> [--estimated]",
    "  npm run economy:cli -- status --project <id> --status <idea|in_progress|ready_for_review|published>",
    "",
    "Revenue entries are manual records of externally confirmed receipts; this command does not verify a sale.",
    "Set AUTOMATON_DB_PATH to select a different local SQLite database.",
  ].join("\n");
}

function parseFlags(args: string[]): Record<string, string | boolean> {
  const result: Record<string, string | boolean> = {};
  for (let index = 0; index < args.length; index++) {
    const part = args[index]!;
    if (!part.startsWith("--")) throw new Error(`Unexpected argument '${part}'.`);
    const key = part.slice(2);
    if (key === "estimated") { result[key] = true; continue; }
    const value = args[++index];
    if (!value || value.startsWith("--")) throw new Error(`--${key} requires a value.`);
    if (key in result) throw new Error(`--${key} may only be specified once.`);
    result[key] = value;
  }
  return result;
}

const [command, ...args] = process.argv.slice(2);
if (!command || command === "--help" || command === "-h") {
  console.log(usage());
} else {
  const dbPath = process.env.AUTOMATON_DB_PATH?.trim() || path.join(process.env.AUTOMATON_USER_DATA_DIR || path.join(os.homedir(), ".automaton"), "state.db");
  let database: ReturnType<typeof createDatabase> | undefined;
  try {
    const flags = parseFlags(args);
    database = createDatabase(dbPath);
    ensureLocalEconomySchema(database.raw);
    if (command === "balance") {
      const projectId = flags.project;
      if (typeof projectId === "string") {
        const project = getLocalProject(database.raw, projectId);
        if (!project) throw new Error("Project does not exist.");
        console.log(JSON.stringify({ project, balance: JSON.parse(formatLocalBalance(getLocalProjectBalance(database.raw, projectId))) }, null, 2));
      } else {
        console.log(JSON.stringify({ balance: JSON.parse(formatLocalBalance(getLocalTotalBalance(database.raw))) }, null, 2));
      }
    } else if (command === "record") {
      const projectId = requiredString(flags.project, "--project");
      const type = requiredString(flags.type, "--type");
      if (type !== "revenue" && type !== "api_cost" && type !== "other_cost") throw new Error("--type must be revenue, api_cost, or other_cost.");
      const amount = parseUsdMicros(requiredString(flags.amount, "--amount"));
      const note = requiredString(flags.note, "--note");
      const id = recordLocalLedgerEntry(database.raw, { projectId, type: type as LocalLedgerType, amountMicros: amount, note, estimated: flags.estimated === true });
      console.log(`Ledger entry recorded: ${id} (${type}, ${flags.amount} USD${flags.estimated ? ", estimated" : ""}).`);
    } else if (command === "status") {
      const projectId = requiredString(flags.project, "--project");
      const status = requiredString(flags.status, "--status");
      if (status !== "idea" && status !== "in_progress" && status !== "ready_for_review" && status !== "published") throw new Error("--status is not supported.");
      updateLocalProjectStatus(database.raw, projectId, status as LocalProjectStatus);
      console.log(`Project ${projectId} status updated to ${status}.`);
    } else {
      throw new Error(`Unsupported command '${command}'.\n\n${usage()}`);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Local bookkeeping command failed safely.");
    process.exitCode = 1;
  } finally {
    database?.close();
  }
}

function requiredString(value: string | boolean | undefined, option: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${option} is required.`);
  return value.trim();
}
