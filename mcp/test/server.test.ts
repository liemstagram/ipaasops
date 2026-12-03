import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/server.js";
import { loadAdapters } from "../src/adapters/index.js";
import { DEMO_NOW } from "../src/demo.js";
import type { PlatformAdapter } from "../src/schema.js";

async function connect(getAdapters: () => PlatformAdapter[]) {
  const server = createServer(getAdapters, () => DEMO_NOW);
  const client = new Client({ name: "test", version: "1.0.0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

const demo = () => loadAdapters({ IPAASOPS_DEMO: "1" });

function text(r: unknown): string {
  return ((r as { content: Array<{ text: string }> }).content[0]!).text;
}

describe("MCP server", () => {
  it("exposes exactly the 5 read-only tools", async () => {
    const client = await connect(demo);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["audit", "explain_failure", "health_check", "list_failures", "search_assets"]);
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint).toBe(true);
      expect(t.annotations?.destructiveHint).toBe(false);
      expect(t.name).not.toMatch(/deploy|restart|delete|update|edit|start|stop/);
    }
  });

  it("list_failures then explain_failure works end to end", async () => {
    const client = await connect(demo);
    const list = JSON.parse(text(await client.callTool({ name: "list_failures", arguments: { since: "24h" } })).split("\n\n")[0]!);
    expect(list.count).toBeGreaterThan(0);
    const f = list.failures.find((x: { app: string }) => x.app === "orders-api");
    const r = await client.callTool({ name: "explain_failure", arguments: { app: f.app, id: f.id } });
    expect(r.isError).toBeFalsy();
    expect(text(r)).toContain("Downstream timeout");
    expect(text(r)).toContain("ipaasteam.com");
  });

  it("health_check, audit and search_assets return JSON", async () => {
    const client = await connect(demo);
    expect(JSON.parse(text(await client.callTool({ name: "health_check", arguments: {} }))).summary.total).toBe(6);
    expect(text(await client.callTool({ name: "audit", arguments: {} }))).toContain("mule3_end_of_life");
    expect(JSON.parse(text(await client.callTool({ name: "search_assets", arguments: { query: "payments" } }))).count).toBe(1);
  });

  it("bad input becomes a readable tool error, not a crash", async () => {
    const client = await connect(demo);
    const r = await client.callTool({ name: "list_failures", arguments: { since: "whenever" } });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/Could not read "since"/);
  });

  it("missing credentials explain how to set up", async () => {
    const client = await connect(() => loadAdapters({}));
    const r = await client.callTool({ name: "health_check", arguments: {} });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/ANYPOINT_CLIENT_ID/);
  });
});
