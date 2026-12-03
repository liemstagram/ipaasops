import { describe, expect, it } from "vitest";
import { DEMO_NOW } from "../src/demo.js";
import { fixtureAdapter, SECRET, SINCE_24H } from "./helpers.js";

describe("health_check", () => {
  it("normalizes CloudHub 1.0 and 2.0 apps across environments", async () => {
    const { adapter } = fixtureAdapter();
    const r = await adapter.healthCheck();
    expect(r.summary).toEqual({ total: 6, running: 4, stopped: 0, failed: 2, deploying: 0, unknown: 0 });
    expect(r.environments.map((e) => e.name)).toEqual(["Production", "Sandbox"]);
    const pay = r.environments[0]!.apps.find((a) => a.name === "payments-papi")!;
    expect(pay).toMatchObject({ target: "cloudhub2", status: "running", workers: 2, runtimeVersion: "4.9.0:5e-java17" });
    const orders = r.environments[0]!.apps.find((a) => a.name === "orders-api")!;
    expect(orders).toMatchObject({ target: "cloudhub", status: "running", workers: 2, workerSize: "Micro", runtimeVersion: "4.6.9" });
    expect(r.attention).toHaveLength(2);
    expect(r.attention.join(" ")).toMatch(/legacy-sftp-sync.*DEPLOY_FAILED/);
  });

  it("respects ANYPOINT_ENVIRONMENTS", async () => {
    const { adapter, client } = fixtureAdapter();
    (client as unknown as { config: { environments: string[] } }).config.environments = ["sandbox"];
    const r = await adapter.healthCheck();
    expect(r.environments.map((e) => e.name)).toEqual(["Sandbox"]);
    expect(r.summary.total).toBe(1);
  });
});

describe("list_failures", () => {
  it("returns down apps and grouped ERROR logs, newest first", async () => {
    const { adapter } = fixtureAdapter();
    const f = await adapter.listFailures(SINCE_24H);
    const ts = f.map((x) => x.timestamp);
    expect([...ts].sort().reverse()).toEqual(ts);
    const timeout = f.find((x) => x.app === "orders-api")!;
    expect(timeout).toMatchObject({ kind: "error_log", errorType: "HTTP:TIMEOUT", occurrences: 3, environment: "Production" });
    expect(f.filter((x) => x.kind === "app_down").map((x) => x.app).sort()).toEqual(["inventory-sync", "legacy-sftp-sync"]);
    expect(f.find((x) => x.app === "customers-sapi")!.occurrences).toBe(3);
  });

  it("ignores errors older than since", async () => {
    const { adapter } = fixtureAdapter();
    const f = await adapter.listFailures(SINCE_24H);
    expect(f.some((x) => x.errorType === "APIKIT:BAD_REQUEST")).toBe(false);
    const week = await adapter.listFailures(new Date(DEMO_NOW.getTime() - 7 * 86_400_000));
    expect(week.some((x) => x.errorType === "APIKIT:BAD_REQUEST")).toBe(true);
  });

  it("a narrow window returns only recent failures", async () => {
    const { adapter } = fixtureAdapter();
    const f = await adapter.listFailures(new Date("2026-12-03T10:00:00Z"));
    expect(f.filter((x) => x.kind === "error_log").map((x) => x.app)).toEqual(["orders-api-sbx"]);
  });

  it("gives stable ids", async () => {
    const a = await fixtureAdapter().adapter.listFailures(SINCE_24H);
    const b = await fixtureAdapter().adapter.listFailures(SINCE_24H);
    expect(a.map((x) => x.id)).toEqual(b.map((x) => x.id));
  });
});

describe("explain_failure", () => {
  async function explain(app: string, pick: (f: Awaited<ReturnType<ReturnType<typeof fixtureAdapter>["adapter"]["listFailures"]>>[number]) => boolean) {
    const { adapter } = fixtureAdapter();
    const f = (await adapter.listFailures(SINCE_24H)).find((x) => x.app === app && pick(x))!;
    return adapter.explainFailure(app, f.id);
  }

  it("SAP timeout: cause, location, downstream, evidence", async () => {
    const e = await explain("orders-api", () => true);
    expect(e.cause.category).toBe("timeout");
    expect(e.location).toBe("post-order-to-sap-flow/processors/3 (orders-api:sap.xml:58)");
    expect(e.downstream).toBe("sap-gw.acme.example:8443");
    expect(e.failure.occurrences).toBe(3);
    expect(e.evidence.length).toBeGreaterThan(1);
    expect(e.evidence.some((l) => l.level === "ERROR")).toBe(true);
  });

  it("Salesforce 401", async () => {
    const e = await explain("customers-sapi", () => true);
    expect(e.cause.category).toBe("unauthorized");
    expect(e.downstream).toBe("acme.my.salesforce.com");
  });

  it("CloudHub 2.0 out of memory", async () => {
    const e = await explain("inventory-sync", (x) => x.summary.includes("Java heap"));
    expect(e.cause.category).toBe("memory");
  });

  it("app that failed to deploy points at the missing property", async () => {
    const e = await explain("legacy-sftp-sync", (x) => x.kind === "app_down");
    expect(e.failure.kind).toBe("app_down");
    expect(e.cause.category).toBe("missing_property");
  });

  it("DataWeave error in sandbox", async () => {
    const e = await explain("orders-api-sbx", () => true);
    expect(e.cause.category).toBe("dataweave");
    expect(e.failure.environment).toBe("Sandbox");
  });

  it("unknown app or id gives a clear error", async () => {
    const { adapter } = fixtureAdapter();
    await expect(adapter.explainFailure("nope", "abc")).rejects.toThrow(/No app named "nope"/);
    await expect(adapter.explainFailure("orders-api", "000000000000")).rejects.toThrow(/list_failures again/);
  });
});

describe("audit", () => {
  it("finds the known risks, high first", async () => {
    const { adapter } = fixtureAdapter();
    const r = await adapter.audit();
    const checks = r.findings.map((f) => `${f.check}:${f.app ?? f.api}`);
    expect(checks).toEqual(
      expect.arrayContaining([
        "mule3_end_of_life:legacy-sftp-sync",
        "old_runtime:customers-sapi",
        "single_worker_production:customers-sapi",
        "app_not_running:inventory-sync",
        "api_no_policies:customers-sapi",
        "api_no_auth_policy:payments-papi",
      ]),
    );
    expect(checks).not.toContain("single_worker_production:orders-api");
    expect(checks).not.toContain("api_no_policies:orders-api");
    expect(r.findings[0]!.severity).toBe("high");
    expect(r.counts.high + r.counts.medium + r.counts.low).toBe(r.findings.length);
    for (const f of r.findings) expect(f.fix.length).toBeGreaterThan(0);
  });
});

describe("search_assets", () => {
  it("searches Exchange in the org", async () => {
    const { adapter, calls } = fixtureAdapter();
    const r = await adapter.searchAssets("order");
    expect(r.map((a) => a.name)).toEqual(["Orders API", "Order Schema", "SAP Orders Template"]);
    expect(r[0]!.url).toMatch(/^https:\/\/anypoint\.mulesoft\.com\/exchange\//);
    const call = calls.find((c) => c.path === "/exchange/api/v2/assets/search")!;
    expect(call.query.search).toBe("order");
    expect(call.query.organizationIds).toBe("7f3c1e2a-5b4d-4c6e-9a8b-1d2e3f4a5b6c");
  });
});

describe("read-only and safe", () => {
  it("every call is a GET except the one OAuth token request", async () => {
    const { adapter, calls } = fixtureAdapter();
    const f = await adapter.listFailures(SINCE_24H);
    await adapter.explainFailure(f[0]!.app, f[0]!.id);
    await adapter.healthCheck();
    await adapter.audit();
    await adapter.searchAssets("api");
    const nonGet = calls.filter((c) => c.method !== "GET");
    expect(nonGet.map((c) => `${c.method} ${c.path}`)).toEqual(["POST /accounts/api/v2/oauth2/token"]);
  });

  it("sends env + org headers to CloudHub and never the secret", async () => {
    const { adapter, calls } = fixtureAdapter();
    await adapter.healthCheck();
    const ch1 = calls.filter((c) => c.path === "/cloudhub/api/v2/applications");
    expect(ch1).toHaveLength(2);
    for (const c of ch1) {
      expect(c.headers["X-ANYPNT-ENV-ID"]).toBeTruthy();
      expect(c.headers["X-ANYPNT-ORG-ID"]).toBe("7f3c1e2a-5b4d-4c6e-9a8b-1d2e3f4a5b6c");
    }
    for (const c of calls.filter((c) => c.method === "GET")) {
      expect(JSON.stringify(c)).not.toContain(SECRET);
    }
  });
});
