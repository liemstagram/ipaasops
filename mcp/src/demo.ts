/**
 * Demo / test mode: serves recorded Anypoint API replies from fixtures/mulesoft
 * instead of calling Anypoint. Shapes follow Anypoint's documented responses.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { FetchLike } from "./adapters/mulesoft/client.js";

/** The fixtures are recorded as if "now" were this moment. */
export const DEMO_NOW = new Date("2026-12-03T12:00:00Z");

const FIXTURE_DIR = fileURLToPath(new URL("../fixtures/mulesoft/", import.meta.url));

const ROUTES: Array<[RegExp, string]> = [
  [/^\/accounts\/api\/v2\/oauth2\/token$/, "token.json"],
  [/^\/accounts\/api\/me$/, "me.json"],
  [/^\/accounts\/api\/organizations\/[^/]+\/environments$/, "environments.json"],
  [/^\/cloudhub\/api\/v2\/applications$/, "ch1-applications.{env}.json"],
  [/^\/cloudhub\/api\/v2\/applications\/([^/]+)\/deployments$/, "ch1-deployments.$1.json"],
  [/^\/cloudhub\/api\/v2\/applications\/([^/]+)\/deployments\/[^/]+\/logs$/, "ch1-logs.$1.json"],
  [/^\/amc\/application-manager\/api\/v2\/organizations\/[^/]+\/environments\/([^/]+)\/deployments$/, "ch2-deployments.$1.json"],
  [/^\/amc\/application-manager\/api\/v2\/organizations\/[^/]+\/environments\/[^/]+\/deployments\/([^/]+)$/, "ch2-deployment.$1.json"],
  [/^\/amc\/application-manager\/api\/v2\/organizations\/[^/]+\/environments\/[^/]+\/deployments\/([^/]+)\/specs$/, "ch2-specs.$1.json"],
  [/^\/amc\/application-manager\/api\/v2\/organizations\/[^/]+\/environments\/[^/]+\/deployments\/([^/]+)\/specs\/[^/]+\/logs$/, "ch2-logs.$1.json"],
  [/^\/apimanager\/api\/v1\/organizations\/[^/]+\/environments\/([^/]+)\/apis$/, "apis.$1.json"],
  [/^\/apimanager\/api\/v1\/organizations\/[^/]+\/environments\/[^/]+\/apis\/([^/]+)\/policies$/, "policies.$1.json"],
  [/^\/exchange\/api\/v2\/assets\/search$/, "exchange-search.json"],
];

export interface RecordedCall {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
}

/** A fetch that answers from fixtures and records every call (tests use the record). */
export function fixtureFetch(calls: RecordedCall[] = []): FetchLike {
  return async (url, init) => {
    const u = new URL(url);
    const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>));
    const method = (init?.method ?? "GET").toUpperCase();
    calls.push({ method, path: u.pathname, query: Object.fromEntries(u.searchParams), headers });
    for (const [re, file] of ROUTES) {
      const m = u.pathname.match(re);
      if (!m) continue;
      const env = headers["X-ANYPNT-ENV-ID"] ?? "none";
      const name = file.replace("$1", m[1] ?? "").replace("{env}", env);
      try {
        const body = readFileSync(FIXTURE_DIR + name, "utf8");
        let json = JSON.parse(body);
        if (name === "exchange-search.json") {
          const q = (u.searchParams.get("search") ?? "").toLowerCase().split(/\s+/).filter(Boolean);
          json = (json as Array<Record<string, string>>).filter((a) =>
            q.every((w) => `${a.name} ${a.assetId} ${a.description ?? ""}`.toLowerCase().includes(w)),
          );
        }
        return new Response(JSON.stringify(json), { status: 200, headers: { "Content-Type": "application/json" } });
      } catch {
        return new Response(JSON.stringify({ message: "Not found" }), { status: 404 });
      }
    }
    return new Response(JSON.stringify({ message: "Not found" }), { status: 404 });
  };
}
