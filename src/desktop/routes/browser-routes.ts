import type { ChatCompletionMessageParam, ChatCompletionTool } from "openai/resources/chat/completions";
import { MAX_BROWSER_TASK_LENGTH, browserLogLine } from "../../core/browser-policy.js";
import { hasSingleKey } from "../../core/validation.js";
import { badRequest, HttpError } from "../../infrastructure/http/http-error.js";
import { describeProviderError, problemBody } from "../../infrastructure/llm/provider-errors.js";
import { BrowserActionError } from "../../infrastructure/browser/browser-controller.js";
import { BROWSER_TOOLS, runBrowserAgent, type BrowserMessage, type BrowserTurn } from "../../infrastructure/browser/browser-agent-loop.js";
import { reply, type Route } from "../router.js";
import type { DesktopServices } from "../services.js";

const BUSY = "Bitte die laufende Anfrage abwarten.";

function toProviderMessages(messages: readonly BrowserMessage[]): ChatCompletionMessageParam[] {
  return messages.map((message) => {
    if (message.role === "tool") return { role: "tool", tool_call_id: message.tool_call_id, content: message.content };
    if (message.role === "assistant" && message.toolCalls && message.toolCalls.length > 0) {
      return {
        role: "assistant",
        content: message.content,
        tool_calls: message.toolCalls.map((call) => ({ id: call.id, type: "function" as const, function: { name: call.function.name, arguments: call.function.arguments } })),
      };
    }
    return { role: message.role, content: message.content };
  });
}

function readTurn(completion: { choices?: readonly { message?: { content?: string | null; tool_calls?: readonly { id?: string; type?: string; function?: { name?: string; arguments?: string } }[] } }[] }): BrowserTurn {
  const message = completion.choices?.[0]?.message;
  const toolCalls = (message?.tool_calls ?? []).flatMap((call) => {
    if (call.type !== "function" || typeof call.id !== "string" || typeof call.function?.name !== "string" || typeof call.function.arguments !== "string") return [];
    return [{ id: call.id, type: "function" as const, function: { name: call.function.name, arguments: call.function.arguments } }];
  });
  return { content: typeof message?.content === "string" ? message.content : "", toolCalls };
}

export function browserRoutes(s: DesktopServices): Route[] {
  return [
    {
      method: "POST",
      path: "/browser/task",
      handle: ({ body }) => {
        if (!hasSingleKey(body, "task") || typeof body.task !== "string" || !body.task.trim() || body.task.length > MAX_BROWSER_TASK_LENGTH) {
          throw badRequest("Ungültiger Browser-Auftrag.");
        }
        if (!s.browser.available) throw new HttpError(503, "Der lokale Browser ist nicht verbunden.");
        const task = body.task.trim();
        return s.requests.run(BUSY, async () => {
          const release = s.runtime.acquire(s.runtime.mode());
          let secret: string | undefined;
          try {
            const result = await runBrowserAgent({
              task,
              controller: s.browser,
              complete: async (messages, tools) => {
                const session = s.session();
                const provider = await session.open();
                secret = session.secret;
                const completion = await provider.complete(toProviderMessages(messages), tools as unknown as ChatCompletionTool[]);
                return readTurn(completion.completion);
              },
            });
            s.data.log(browserLogLine("done"));
            return { answer: result.answer, steps: result.steps };
          } catch (error) {
            if (error instanceof BrowserActionError) return reply(400, { error: error.message, code: "browser_error" });
            const problem = describeProviderError(error, secret);
            s.data.log(problem.message);
            return reply(500, problemBody(problem));
          } finally {
            release();
            await s.browser.close().catch(() => undefined);
          }
        });
      },
    },
  ];
}
