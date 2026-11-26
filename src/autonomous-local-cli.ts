#!/usr/bin/env node
import { runLocalAutonomous } from "./local-autonomous.js";

function usage(): string {
  return [
    "Usage:",
    "  npm run autonomous:local -- --goal \"your goal\"",
    "  npm run autonomous:local -- --resume <goal-id>",
    "",
    "This local-only path uses the shared OPENAI_* provider adapter and SQLite state.",
    "No Conway, wallets, payments, remote sandboxes, or shells are initialized. Child agents are gated by verified ledger profit, capped at three active, non-recursive, budget-reserved, and limited to inert text artifacts.",
    "Self-modification stores and validates proposals only under workspace/proposals; protected files are never edited or executed.",
  ].join("\n");
}

function parseArgs(args: string[]): { goal?: string; resumeGoalId?: string } {
  let goal: string | undefined;
  let resumeGoalId: string | undefined;
  for (let index = 0; index < args.length; index++) {
    const value = args[index]!;
    if (value === "--goal") {
      goal = args[++index];
      if (!goal) throw new Error("--goal requires text.");
    } else if (value.startsWith("--goal=")) {
      goal = value.slice("--goal=".length);
      if (!goal) throw new Error("--goal requires text.");
    } else if (value === "--resume") {
      resumeGoalId = args[++index];
      if (!resumeGoalId) throw new Error("--resume requires a saved goal id.");
    } else if (value === "--help" || value === "-h") {
      console.log(usage());
      process.exit(0);
    } else {
      throw new Error(`Unsupported argument '${value}'.`);
    }
  }
  if (Boolean(goal?.trim()) === Boolean(resumeGoalId?.trim())) {
    throw new Error("Specify exactly one of --goal or --resume.");
  }
  return { goal, resumeGoalId };
}

const controller = new AbortController();
const stop = () => controller.abort(new Error("Stopped by user."));
process.once("SIGINT", stop);
process.once("SIGTERM", stop);

try {
  const options = parseArgs(process.argv.slice(2));
  const result = await runLocalAutonomous({ ...options, signal: controller.signal });
  console.log(`Goal: ${result.goalId}`);
  console.log(`Status: ${result.status}; tasks ${result.completedTasks}/${result.totalTasks}.`);
  console.log(`Provider calls: ${result.providerCalls}; tokens charged/estimated: ${result.tokensChargedOrEstimated}.`);
  console.log(`Local monthly estimated spend: $${result.monthlyEstimatedSpendUsd.toFixed(4)} (not a provider billing cap).`);
  console.log(`Stop reason: ${result.stoppedReason}`);
} catch (error) {
  if (error instanceof Error && /^(OPENAI_API_KEY is not set|OPENAI_BASE_URL must|No valid local price estimate is configured|Goal is too long|Provide exactly one|Specify exactly one|Unsupported argument|--goal requires|--resume requires|No saved goal exists|Goal '.*' is already|Planner response|Planner must return|Plan task)/i.test(error.message)) {
    console.error(error.message);
  } else {
    const status = (error as { status?: unknown })?.status;
    console.error(typeof status === "number"
      ? `Local autonomous run failed (HTTP ${status}); review provider settings and the persisted goal before resuming.`
      : "Local autonomous run failed; review provider settings and the persisted goal before resuming.");
  }
  process.exitCode = 1;
} finally {
  process.removeListener("SIGINT", stop);
  process.removeListener("SIGTERM", stop);
}
