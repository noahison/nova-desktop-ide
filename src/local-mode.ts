import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import readline from "node:readline/promises";
import type { ChatCompletionMessageParam, ChatCompletionTool } from "openai/resources/chat/completions";
import { createLocalOpenRouterProvider, LOCAL_SPEND_LIMIT_USD } from "./local-provider.js";

export { loadProjectOpenAiEnv, LOCAL_SPEND_LIMIT_USD } from "./local-provider.js";

export const LOCAL_SAFE_TOOLS: ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "calculate",
      description: "Evaluate a basic arithmetic expression locally.",
      parameters: {
        type: "object",
        properties: { expression: { type: "string", description: "Arithmetic only" } },
        required: ["expression"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_local_time",
      description: "Return the computer's current local date and time.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
];

const MAX_TOOL_ROUNDS = 3;
const MAX_TOOL_CALLS_PER_ROUND = 3;

export function calculateExpression(expression: string): number {
  const source = expression.trim();
  if (!source || source.length > 200) throw new Error("Expression is empty or too long.");

  let index = 0;
  const skipSpace = () => { while (/\s/.test(source[index] ?? "")) index++; };
  const parseNumber = (): number => {
    skipSpace();
    const match = source.slice(index).match(/^(?:\d+(?:\.\d*)?|\.\d+)/);
    if (!match) throw new Error("Expected a number.");
    index += match[0].length;
    return Number(match[0]);
  };
  const parseFactor = (): number => {
    skipSpace();
    if (source[index] === "+") { index++; return parseFactor(); }
    if (source[index] === "-") { index++; return -parseFactor(); }
    if (source[index] === "(") {
      index++;
      const value = parseExpression();
      skipSpace();
      if (source[index] !== ")") throw new Error("Missing closing parenthesis.");
      index++;
      return value;
    }
    return parseNumber();
  };
  const parseTerm = (): number => {
    let value = parseFactor();
    while (true) {
      skipSpace();
      const operator = source[index];
      if (operator !== "*" && operator !== "/") return value;
      index++;
      const rhs = parseFactor();
      if (operator === "/" && rhs === 0) throw new Error("Division by zero.");
      value = operator === "*" ? value * rhs : value / rhs;
    }
  };
  const parseExpression = (): number => {
    let value = parseTerm();
    while (true) {
      skipSpace();
      const operator = source[index];
      if (operator !== "+" && operator !== "-") return value;
      index++;
      const rhs = parseTerm();
      value = operator === "+" ? value + rhs : value - rhs;
    }
  };

  const result = parseExpression();
  skipSpace();
  if (index !== source.length || !Number.isFinite(result)) throw new Error("Invalid arithmetic expression.");
  return result;
}

export function executeLocalTool(name: string, rawArguments: string): string {
  let args: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(rawArguments || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    args = parsed as Record<string, unknown>;
  } catch {
    return "Invalid tool arguments: expected a JSON object.";
  }
  if (name === "calculate") {
    if (typeof args.expression !== "string") return "Invalid arguments: expression must be text.";
    try { return String(calculateExpression(args.expression)); }
    catch (error) { return error instanceof Error ? `Calculation failed: ${error.message}` : "Calculation failed."; }
  }
  if (name === "get_local_time") return new Date().toLocaleString();
  return `Tool '${name}' is not available in local-only mode.`;
}

function localAgentContext(): { name: string; prompt?: string } {
  const configFile = path.join(process.env.AUTOMATON_USER_DATA_DIR || path.join(os.homedir(), ".automaton"), "automaton.json");
  try {
    const raw = JSON.parse(fs.readFileSync(configFile, "utf8")) as Record<string, unknown>;
    return {
      name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : "Nova",
      prompt: typeof raw.genesisPrompt === "string" ? raw.genesisPrompt : undefined,
    };
  } catch {
    return { name: "Nova" };
  }
}

export async function runLocalAssistant(): Promise<void> {
  const provider = createLocalOpenRouterProvider();
  const agent = localAgentContext();
  const configuredPrompt = process.env.OPENAI_SYSTEM_PROMPT?.trim() || agent.prompt;
  const systemPrompt = `${configuredPrompt || `Du bist ${agent.name}, ein hilfreicher lokaler Assistent. Antworte direkt und sachlich.`}\n\nLokaler OpenAI-kompatibler Modus: Es sind ausschließlich die lokalen Werkzeuge calculate und get_local_time verfügbar. Nutze keine Conway-Dienste, Cloud-VMs, Zahlungen, Wallets, Domains, Social-Media- oder anderen Remote-Tools. Behaupte nicht, außerhalb dieses Chats gehandelt zu haben.`;
  const messages: ChatCompletionMessageParam[] = [{ role: "system", content: systemPrompt }];
  const monthlySpend = provider.getMonthlyEstimate();

  console.log(`${agent.name} — lokaler OpenAI-kompatibler Chat (${provider.model})`);
  console.log("Nur lokale Zeit- und Rechenwerkzeuge sind verfügbar.");
  console.log(`Lokales monatliches Nutzungslimit: $${monthlySpend.toFixed(4)} / $${LOCAL_SPEND_LIMIT_USD.toFixed(2)} (konservative Schätzung, kein Anbieter-Billing-Limit).`);
  console.log("/exit beendet den Chat.\n");

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    while (true) {
      let text: string;
      try { text = (await rl.question("> ")).trim(); }
      catch { break; }
      if (!text) continue;
      if (["/exit", "/quit"].includes(text.toLowerCase())) break;
      messages.push({ role: "user", content: text });

      let finished = false;
      for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
        let reply;
        try {
          reply = await provider.complete(messages, LOCAL_SAFE_TOOLS);
        } catch (error) {
          const status = (error as { status?: unknown })?.status;
          console.error(typeof status === "number"
            ? `OpenRouter/OpenAI-compatible request failed (HTTP ${status}); the local reservation remains counted.`
            : "Provider request failed; the local reservation remains counted. Sensitive details were omitted.");
          finished = true;
          break;
        }
        const choice = reply.completion.choices[0];
        if (!choice) {
          console.error("Provider returned no completion.");
          finished = true;
          break;
        }
        console.log(`[usage] ${reply.tokensChargedToRun} tokens charged/estimated; local monthly estimate $${reply.estimatedMonthlySpendUsd.toFixed(4)} / $${LOCAL_SPEND_LIMIT_USD.toFixed(2)}`);
        const answer = choice.message;
        const calls = (answer.tool_calls || []).filter((call) => call.type === "function");
        messages.push({
          role: "assistant",
          content: answer.content,
          tool_calls: calls.map((call) => ({
            id: call.id,
            type: "function",
            function: { name: call.function.name, arguments: call.function.arguments },
          })),
        });
        if (calls.length === 0) {
          console.log(`${agent.name}: ${answer.content || "(keine Textantwort)"}\n`);
          finished = true;
          break;
        }
        for (const [index, call] of calls.entries()) {
          const result = index < MAX_TOOL_CALLS_PER_ROUND
            ? executeLocalTool(call.function.name, call.function.arguments)
            : "Per response, only three local tool calls are allowed.";
          messages.push({ role: "tool", tool_call_id: call.id, content: result });
        }
      }
      if (!finished) console.log("Lokale Werkzeugrunde beendet; stelle bei Bedarf eine weitere Frage.\n");
    }
  } finally {
    rl.close();
  }
}
