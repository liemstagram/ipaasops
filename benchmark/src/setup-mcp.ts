/** Setups 1 and 2: Claude with an MCP server's tools (ours, or MuleSoft's own). */
import Anthropic from "@anthropic-ai/sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Toolbox } from "./agent.js";


/** Env for a child MCP server: everything except the Claude credentials. */
function childEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && !k.startsWith("ANTHROPIC_")) env[k] = v;
  }
  return { ...env, ...extra };
}

async function mcpToolbox(command: string, args: string[], env: Record<string, string>): Promise<Toolbox> {
  const transport = new StdioClientTransport({ command, args, env, stderr: "ignore" });
  const client = new Client({ name: "ipaasops-benchmark", version: "0.1.0" });
  await client.connect(transport);
  const { tools } = await client.listTools();
  return {
    tools: tools.map(
      (t): Anthropic.Beta.BetaTool => ({
        name: t.name,
        description: t.description ?? "",
        input_schema: t.inputSchema as Anthropic.Beta.BetaTool["input_schema"],
      }),
    ),
    async call(block) {
      const result = await client.callTool({ name: block.name, arguments: (block.input ?? {}) as Record<string, unknown> });
      const parts = (result.content ?? []) as Array<{ type: string; text?: string }>;
      const text = parts
        .filter((p) => p.type === "text" && p.text)
        .map((p) => p.text)
        .join("\n");
      return { type: "tool_result", tool_use_id: block.id, content: text || "(no output)", is_error: result.isError === true };
    },
    close: () => client.close(),
  };
}

export async function ipaasopsToolbox(demo: boolean): Promise<Toolbox> {
  const entry = fileURLToPath(new URL("../../mcp/dist/index.js", import.meta.url));
  if (!existsSync(entry)) throw new Error("Build the MCP server first: cd ../mcp && npm install && npm run build");
  return mcpToolbox(process.execPath, [entry], childEnv(demo ? { IPAASOPS_DEMO: "1" } : {}));
}

export async function mulesoftToolbox(): Promise<Toolbox> {
  const [command, ...args] = (process.env.MULESOFT_MCP_COMMAND ?? "npx -y @mulesoft/mcp-server start").split(/\s+/).filter(Boolean);
  return mcpToolbox(command!, args, childEnv());
}
