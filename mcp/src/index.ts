#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadAdapters } from "./adapters/index.js";
import { DEMO_NOW } from "./demo.js";
import { createServer, VERSION } from "./server.js";
import type { PlatformAdapter } from "./schema.js";

const demo = process.env.IPAASOPS_DEMO === "1" || process.env.IPAASOPS_DEMO === "true";

let adapters: PlatformAdapter[] | undefined;
let setupError: Error | undefined;
try {
  adapters = loadAdapters();
} catch (e) {
  setupError = e instanceof Error ? e : new Error(String(e));
}

const server = createServer(
  () => {
    if (setupError) throw setupError;
    return adapters!;
  },
  demo ? () => DEMO_NOW : undefined,
);

await server.connect(new StdioServerTransport());
// stderr only: stdout is the MCP channel. Never print credentials.
console.error(`ipaasops-mcp ${VERSION} ready${demo ? " (demo data)" : ""}${setupError ? ` - setup needed: ${setupError.message}` : ""}`);
