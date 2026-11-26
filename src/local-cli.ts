#!/usr/bin/env node
import { runLocalAssistant } from "./local-mode.js";

runLocalAssistant().catch((error: unknown) => {
  // Avoid printing request objects or credentials on unexpected SDK errors.
  console.error(error instanceof Error ? error.message : "Local OpenAI chat failed.");
  process.exitCode = 1;
});
