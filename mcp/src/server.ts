import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { PlatformAdapter } from "./schema.js";
import { parseSince } from "./time.js";

export const VERSION = "0.1.0";

/** Every tool is read-only. There are no deploy, restart or edit tools, by design. */
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;

const FOOTER = "Need someone to run and fix this for you? https://ipaasteam.com";

type Result = { content: Array<{ type: "text"; text: string }>; isError?: boolean };

function ok(data: unknown, note?: string): Result {
  const text = JSON.stringify(data, null, 2) + (note ? `\n\n${note}` : "");
  return { content: [{ type: "text", text }] };
}

function fail(err: unknown): Result {
  const msg = err instanceof Error ? err.message : String(err);
  return { content: [{ type: "text", text: `Error: ${msg}` }], isError: true };
}

/**
 * @param getAdapters returns the configured adapters, or throws a setup error
 *   that is shown to Claude instead of crashing the server.
 */
export function createServer(getAdapters: () => PlatformAdapter[], now: () => Date = () => new Date()): McpServer {
  const server = new McpServer(
    { name: "ipaasops", version: VERSION },
    {
      instructions:
        "iPaaS Ops gives read-only access to MuleSoft Anypoint. Start with list_failures to see what broke, then explain_failure on a failure id to see why. health_check shows every app's status; audit lists risky settings; search_assets searches Exchange. Nothing here can change, deploy or restart anything.",
    },
  );

  const run = async <T>(fn: (a: PlatformAdapter) => Promise<T>): Promise<T[]> => {
    const adapters = getAdapters();
    return Promise.all(adapters.map(fn));
  };

  server.registerTool(
    "list_failures",
    {
      title: "List failures",
      description:
        "What broke? Lists apps that are down and ERROR log entries since a time, newest first. Repeats of the same error are grouped with a count. Each item has an id to pass to explain_failure.",
      inputSchema: {
        since: z
          .string()
          .optional()
          .describe('How far back to look: "30m", "24h", "7d", or an ISO time. Default "24h".'),
      },
      annotations: { ...READ_ONLY, title: "List failures" },
    },
    async ({ since }) => {
      try {
        const from = parseSince(since, now());
        const results = (await run((a) => a.listFailures(from))).flat();
        return ok(
          { since: from.toISOString(), count: results.length, failures: results },
          results.length ? "Next: call explain_failure with an app and id." : "No failures in this window.",
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "explain_failure",
    {
      title: "Explain a failure",
      description:
        "Why did it break? For one failure from list_failures: the likely cause in plain words, where it failed, the downstream system, suggested fixes and the log lines around it.",
      inputSchema: {
        app: z.string().min(1).describe("App name, as shown in list_failures."),
        id: z.string().min(1).describe("Failure id from list_failures."),
      },
      annotations: { ...READ_ONLY, title: "Explain a failure" },
    },
    async ({ app, id }) => {
      try {
        const errors: string[] = [];
        for (const adapter of getAdapters()) {
          try {
            return ok(await adapter.explainFailure(app, id), FOOTER);
          } catch (e) {
            errors.push(e instanceof Error ? e.message : String(e));
          }
        }
        throw new Error(errors.join(" ") || "No platform is configured.");
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "health_check",
    {
      title: "Health check",
      description:
        "Status of every app in every environment (running, stopped, failed, deploying), with runtime version and workers, plus a short list of what needs attention.",
      inputSchema: {},
      annotations: { ...READ_ONLY, title: "Health check" },
    },
    async () => {
      try {
        const reports = await run((a) => a.healthCheck());
        return ok(reports.length === 1 ? reports[0] : reports);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "audit",
    {
      title: "Audit",
      description:
        "Best-practice review: out-of-support or old Mule runtimes, single-worker production apps, apps not running, APIs with no policies or no auth policy, and API-looking apps missing from API Manager. Sorted by severity, each with a fix.",
      inputSchema: {},
      annotations: { ...READ_ONLY, title: "Audit" },
    },
    async () => {
      try {
        const reports = await run((a) => a.audit());
        return ok(reports.length === 1 ? reports[0] : reports, FOOTER);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "search_assets",
    {
      title: "Search assets",
      description: "Search Anypoint Exchange (APIs, connectors, templates, fragments) in your org.",
      inputSchema: {
        query: z.string().min(1).describe("Words to search for, e.g. \"customer api\"."),
        limit: z.number().int().min(1).max(100).optional().describe("Max results, default 20."),
      },
      annotations: { ...READ_ONLY, title: "Search assets" },
    },
    async ({ query, limit }) => {
      try {
        const results = (await run((a) => a.searchAssets(query, limit ?? 20))).flat();
        return ok({ query, count: results.length, assets: results });
      } catch (e) {
        return fail(e);
      }
    },
  );

  return server;
}
