import type Anthropic from "@anthropic-ai/sdk";
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { runTask } from "../src/agent.js";
import { toPlaywrightKeys } from "../src/setup-computer.js";
import { ipaasopsToolbox } from "../src/setup-mcp.js";

/** A stand-in for the Claude client that replays scripted responses. */
function fakeClient(script: Array<Partial<Anthropic.Beta.BetaMessage>>) {
  const requests: Anthropic.Beta.MessageCreateParamsNonStreaming[] = [];
  const client = {
    beta: {
      messages: {
        create: async (params: Anthropic.Beta.MessageCreateParamsNonStreaming) => {
          requests.push(structuredClone(params));
          const next = script.shift();
          if (!next) throw new Error("script ran out");
          return { model: "claude-fable-5-2", usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 50, cache_creation_input_tokens: 10 }, ...next };
        },
      },
    },
  } as unknown as Anthropic;
  return { client, requests };
}

const built = existsSync(new URL("../../mcp/dist/index.js", import.meta.url));

describe.skipIf(!built)("agent loop with the iPaaS Ops MCP server (demo data)", () => {
  it("bridges MCP tools, returns results, and totals usage", async () => {
    const toolbox = await ipaasopsToolbox(true);
    try {
      expect(toolbox.tools.map((t) => ("name" in t ? t.name : "")).sort()).toEqual(["audit", "explain_failure", "health_check", "list_failures", "search_assets"]);
      const { client, requests } = fakeClient([
        { stop_reason: "tool_use", content: [{ type: "tool_use", id: "tu_1", name: "list_failures", input: { since: "24h" } }] as Anthropic.Beta.BetaContentBlock[] },
        { stop_reason: "end_turn", content: [{ type: "text", text: "orders-api timed out calling SAP." }] as Anthropic.Beta.BetaContentBlock[] },
      ]);
      const r = await runTask({ client, model: "claude-fable-5-2", effort: "medium", prompt: "What broke?", toolbox, maxTurns: 5 });
      expect(r.answer).toBe("orders-api timed out calling SAP.");
      expect(r).toMatchObject({ turns: 2, toolCalls: 1, stopReason: "end_turn", modelServed: "claude-fable-5-2" });
      expect(r.usage).toEqual({ input: 200, output: 40, cacheRead: 100, cacheWrite: 20 });

      const second = requests[1]!;
      const last = second.messages.at(-1)!;
      expect(last.role).toBe("user");
      const result = (last.content as Anthropic.Beta.BetaToolResultBlockParam[])[0]!;
      expect(result.tool_use_id).toBe("tu_1");
      expect(String(result.content)).toContain("HTTP:TIMEOUT");
      expect(second.output_config?.effort).toBe("medium");
    } finally {
      await toolbox.close();
    }
  });

  it("stops at maxTurns and reports a tool error instead of throwing", async () => {
    const toolbox = await ipaasopsToolbox(true);
    try {
      const loop = { stop_reason: "tool_use" as const, content: [{ type: "tool_use", id: "tu_x", name: "no_such_tool", input: {} }] as Anthropic.Beta.BetaContentBlock[] };
      const { client, requests } = fakeClient([loop, loop]);
      const r = await runTask({ client, model: "claude-fable-5-2", effort: "low", prompt: "x", toolbox, maxTurns: 2 });
      expect(r.stopReason).toBe("max_turns");
      const result = (requests[1]!.messages.at(-1)!.content as Anthropic.Beta.BetaToolResultBlockParam[])[0]!;
      expect(result.is_error).toBe(true);
    } finally {
      await toolbox.close();
    }
  });
});

describe("computer use key names", () => {
  it.each([
    ["Return", "Enter"],
    ["ctrl+shift+a", "Control+Shift+a"],
    ["super+l", "Meta+l"],
    ["Page_Down", "PageDown"],
    ["f5", "F5"],
  ])("%s -> %s", (input, expected) => expect(toPlaywrightKeys(input)).toBe(expected));
});
