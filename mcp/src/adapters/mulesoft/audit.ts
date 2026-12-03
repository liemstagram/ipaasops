/**
 * Best-practice checks on what Anypoint reports. Pure functions: no API calls.
 */
import type { App, AuditFinding, Environment } from "../../schema.js";

/** Oldest Mule 4 minor we don't flag. Bump when MuleSoft moves its LTS line. */
export const MIN_RECOMMENDED_MULE = "4.6";

export interface ApiInstanceInfo {
  id: string;
  name: string;
  environment: string;
  production: boolean;
  status?: string;
  policies: string[];
}

const AUTH_POLICIES = /client-id-enforcement|jwt|oauth|openid|basic-authentication|ldap|ip-allowlist|ip-whitelist/i;

function versionLess(a: string, b: string): boolean {
  const pa = a.split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  const pb = b.split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x < y;
  }
  return false;
}

export function auditApps(apps: App[], envs: Environment[]): AuditFinding[] {
  const prod = new Set(envs.filter((e) => e.production).map((e) => e.name));
  const out: AuditFinding[] = [];
  for (const app of apps) {
    const isProd = prod.has(app.environment);
    const v = app.runtimeVersion;
    if (v && v.startsWith("3.")) {
      out.push({
        severity: "high",
        check: "mule3_end_of_life",
        environment: app.environment,
        app: app.name,
        detail: `Runs Mule ${v}. Mule 3 is out of support.`,
        fix: "Plan a Mule 4 migration (MuleSoft's Migration Assistant handles part of it).",
      });
    } else if (v && versionLess(v, MIN_RECOMMENDED_MULE)) {
      out.push({
        severity: "medium",
        check: "old_runtime",
        environment: app.environment,
        app: app.name,
        detail: `Runs Mule ${v}, older than ${MIN_RECOMMENDED_MULE}.`,
        fix: "Upgrade to the current Mule 4 LTS release and retest.",
      });
    }
    if (isProd && app.workers === 1 && app.status === "running") {
      out.push({
        severity: "medium",
        check: "single_worker_production",
        environment: app.environment,
        app: app.name,
        detail: "Production app on 1 worker/replica: any restart or crash means downtime.",
        fix: "Run at least 2 workers/replicas in production.",
      });
    }
    if (app.status === "failed" || (isProd && app.status === "stopped")) {
      out.push({
        severity: isProd ? "high" : "low",
        check: "app_not_running",
        environment: app.environment,
        app: app.name,
        detail: `App status is ${app.rawStatus}.`,
        fix: "Run explain_failure on its latest error, or undeploy it if it is no longer used.",
      });
    }
  }
  return out;
}

export function auditApis(apis: ApiInstanceInfo[], apps: App[]): AuditFinding[] {
  const out: AuditFinding[] = [];
  for (const api of apis) {
    if (api.policies.length === 0) {
      out.push({
        severity: api.production ? "high" : "low",
        check: "api_no_policies",
        environment: api.environment,
        api: api.name,
        detail: "API instance has no policies applied: anyone who can reach it can call it.",
        fix: "Apply at least Client ID Enforcement (or JWT/OAuth) and a rate limit.",
      });
    } else if (!api.policies.some((p) => AUTH_POLICIES.test(p))) {
      out.push({
        severity: api.production ? "medium" : "low",
        check: "api_no_auth_policy",
        environment: api.environment,
        api: api.name,
        detail: `Policies (${api.policies.join(", ")}) include no authentication policy.`,
        fix: "Add Client ID Enforcement, JWT validation or OAuth.",
      });
    }
  }

  // Heuristic: apps that look like APIs but have no API Manager instance with a matching name.
  for (const app of apps) {
    if (!/-(api|eapi|papi|sapi|xapi)$/i.test(app.name)) continue;
    const n = app.name.toLowerCase();
    const found = apis
      .filter((a) => a.environment === app.environment)
      .map((a) => a.name.toLowerCase())
      .some((a) => a === n || n.includes(a) || a.includes(n));
    if (!found) {
      out.push({
        severity: "low",
        check: "app_not_in_api_manager",
        environment: app.environment,
        app: app.name,
        detail: "Looks like an API but no API Manager instance with a matching name was found (name match only).",
        fix: "If it is an API, register it in API Manager and enable autodiscovery so policies apply.",
      });
    }
  }
  return out;
}
