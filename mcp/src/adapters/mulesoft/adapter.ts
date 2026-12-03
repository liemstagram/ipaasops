/**
 * MuleSoft (Anypoint Platform) adapter: turns Anypoint API replies into the
 * normalized schema. Covers CloudHub 1.0 and CloudHub 2.0 / Runtime Fabric.
 * Every call is a GET.
 */
import { createHash } from "node:crypto";
import type {
  App,
  AppStatus,
  Asset,
  AuditReport,
  Environment,
  Explanation,
  Failure,
  HealthReport,
  LogLevel,
  LogLine,
  PlatformAdapter,
} from "../../schema.js";
import { auditApis, auditApps, type ApiInstanceInfo } from "./audit.js";
import { AnypointClient, AnypointError } from "./client.js";
import { classify, downstreamHost, errorType, location, summarize } from "./explain.js";

// ---- Raw Anypoint shapes (only the fields we read) -------------------------

interface RawMe {
  user?: { organization?: { id: string } };
  client?: { org_id?: string };
}
interface RawEnvironment {
  id: string;
  name: string;
  isProduction?: boolean;
  type?: string;
}
interface RawCh1App {
  domain: string;
  status: string;
  region?: string;
  lastUpdateTime?: number;
  muleVersion?: { version?: string } | string;
  workers?: { amount?: number; type?: { name?: string } };
}
interface RawCh1Deployment {
  deploymentId: string;
  createTime?: number;
}
interface RawCh1LogRecord {
  recordId?: string;
  event?: { timestamp?: number; priority?: string; message?: string; loggerName?: string };
}
interface RawCh2DeploymentSummary {
  id: string;
  name: string;
  status?: string;
  lastModifiedDate?: number;
  application?: { status?: string };
  target?: { provider?: string };
  currentRuntimeVersion?: string;
}
interface RawCh2Deployment extends RawCh2DeploymentSummary {
  target?: {
    provider?: string;
    targetId?: string;
    replicas?: number;
    deploymentSettings?: { runtimeVersion?: string; instanceType?: string };
  };
  application?: { status?: string; vCores?: number };
  replicas?: Array<{ id: string; state?: string }>;
}
interface RawCh2Spec {
  version: string;
  createdAt?: number;
}
interface RawCh2LogRecord {
  timestamp?: number | string;
  logLevel?: string;
  message?: string;
  context?: { logger?: string };
}
interface RawApiAsset {
  exchangeAssetName?: string;
  assetId?: string;
  apis?: Array<{ id: number | string; instanceLabel?: string | null; status?: string; assetId?: string }>;
}
interface RawPolicy {
  policyTemplateId?: string;
  template?: { assetId?: string };
  assetId?: string;
}
interface RawExchangeAsset {
  groupId: string;
  assetId: string;
  version?: string;
  name?: string;
  type?: string;
  description?: string;
}

// ---- Helpers ---------------------------------------------------------------

function iso(t: number | string | undefined): string {
  if (t === undefined) return new Date(0).toISOString();
  const d = typeof t === "number" ? new Date(t) : new Date(/^\d+$/.test(t) ? Number(t) : t);
  return isNaN(d.getTime()) ? new Date(0).toISOString() : d.toISOString();
}

function level(raw: string | undefined): LogLevel {
  const v = (raw ?? "").toUpperCase();
  if (v.startsWith("ERR") || v === "FATAL" || v === "SYSTEM_ERROR") return "ERROR";
  if (v.startsWith("WARN")) return "WARN";
  if (v === "DEBUG" || v === "TRACE") return "DEBUG";
  return "INFO";
}

function ch1Status(s: string): AppStatus {
  switch (s) {
    case "STARTED":
      return "running";
    case "UNDEPLOYED":
    case "STOPPED":
      return "stopped";
    case "DEPLOY_FAILED":
    case "FAILED":
      return "failed";
    case "DEPLOYING":
    case "STARTING":
    case "UPDATING":
      return "deploying";
    default:
      return "unknown";
  }
}

function ch2Status(d: RawCh2DeploymentSummary): AppStatus {
  const app = d.application?.status ?? "";
  const dep = d.status ?? "";
  if (dep === "FAILED") return "failed";
  if (dep === "APPLYING") return "deploying";
  if (app === "RUNNING") return "running";
  if (app === "NOT_RUNNING" || app === "STOPPED") return "stopped";
  return "unknown";
}

/** Stable short id for a failure, so Claude can pass it back to explain_failure. */
export function failureId(app: string, environment: string, line: Pick<LogLine, "timestamp" | "message" | "recordId">): string {
  const basis = line.recordId ?? `${line.timestamp}|${line.message.slice(0, 300)}`;
  return createHash("sha256").update(`${environment}|${app}|${basis}`).digest("hex").slice(0, 12);
}

/** Group key so the same error repeated 500 times shows once. */
function signature(line: LogLine): string {
  return (errorType(line.message) ?? summarize(line.message)).replace(/\d+/g, "#").slice(0, 160);
}

export interface MulesoftAdapterOptions {
  now?: () => Date;
  /** Max log lines read per app per call. */
  logLimit?: number;
}

// ---- Adapter ---------------------------------------------------------------

export class MulesoftAdapter implements PlatformAdapter {
  readonly platform = "mulesoft" as const;
  private orgId?: string;
  private envs?: Environment[];
  private readonly now: () => Date;
  private readonly logLimit: number;

  constructor(
    private readonly client: AnypointClient,
    opts: MulesoftAdapterOptions = {},
  ) {
    this.now = opts.now ?? (() => new Date());
    this.logLimit = opts.logLimit ?? 500;
  }

  // -- org + environments --

  private async org(): Promise<string> {
    if (this.orgId) return this.orgId;
    if (this.client.configuredOrgId) return (this.orgId = this.client.configuredOrgId);
    const me = await this.client.get<RawMe>("/accounts/api/me");
    const id = me.user?.organization?.id ?? me.client?.org_id;
    if (!id) throw new AnypointError("Could not find the organization id. Set ANYPOINT_ORG_ID.");
    return (this.orgId = id);
  }

  async environments(): Promise<Environment[]> {
    if (this.envs) return this.envs;
    const org = await this.org();
    const res = await this.client.get<{ data?: RawEnvironment[] } | RawEnvironment[]>(
      `/accounts/api/organizations/${org}/environments`,
    );
    const raw = Array.isArray(res) ? res : (res.data ?? []);
    const filter = this.client.environmentFilter.map((s) => s.toLowerCase());
    this.envs = raw
      .map((e) => ({ id: e.id, name: e.name, production: e.isProduction ?? e.type === "production" }))
      .filter((e) => filter.length === 0 || filter.includes(e.name.toLowerCase()));
    return this.envs;
  }

  private envHeaders(env: Environment, org: string): Record<string, string> {
    return { "X-ANYPNT-ENV-ID": env.id, "X-ANYPNT-ORG-ID": org };
  }

  // -- apps --

  async listApps(): Promise<App[]> {
    const org = await this.org();
    const envs = await this.environments();
    const perEnv = await Promise.all(envs.map((env) => this.appsIn(env, org)));
    return perEnv.flat();
  }

  private async appsIn(env: Environment, org: string): Promise<App[]> {
    const [ch1, ch2] = await Promise.all([
      this.client
        .get<RawCh1App[]>("/cloudhub/api/v2/applications", { headers: this.envHeaders(env, org) })
        .catch(() => [] as RawCh1App[]),
      this.client
        .get<{ items?: RawCh2DeploymentSummary[] }>(
          `/amc/application-manager/api/v2/organizations/${org}/environments/${env.id}/deployments`,
        )
        .catch(() => ({ items: [] as RawCh2DeploymentSummary[] })),
    ]);

    const apps: App[] = ch1.map((a) => ({
      platform: "mulesoft",
      id: a.domain,
      name: a.domain,
      environment: env.name,
      target: "cloudhub",
      status: ch1Status(a.status),
      rawStatus: a.status,
      runtimeVersion: typeof a.muleVersion === "string" ? a.muleVersion : a.muleVersion?.version,
      workers: a.workers?.amount,
      workerSize: a.workers?.type?.name,
      region: a.region,
      lastUpdated: a.lastUpdateTime ? iso(a.lastUpdateTime) : undefined,
    }));

    const details = await Promise.all(
      (ch2.items ?? []).map((d) =>
        this.client
          .get<RawCh2Deployment>(
            `/amc/application-manager/api/v2/organizations/${org}/environments/${env.id}/deployments/${d.id}`,
          )
          .catch(() => d as RawCh2Deployment),
      ),
    );
    for (const d of details) {
      apps.push({
        platform: "mulesoft",
        id: d.id,
        name: d.name,
        environment: env.name,
        target: d.target?.provider === "MC" || !d.target?.provider ? "cloudhub2" : "runtime-fabric",
        status: ch2Status(d),
        rawStatus: [d.status, d.application?.status].filter(Boolean).join("/"),
        runtimeVersion: d.target?.deploymentSettings?.runtimeVersion ?? d.currentRuntimeVersion,
        workers: d.target?.replicas ?? d.replicas?.length,
        workerSize: d.target?.deploymentSettings?.instanceType,
        lastUpdated: d.lastModifiedDate ? iso(d.lastModifiedDate) : undefined,
      });
    }
    return apps;
  }

  // -- logs --

  async logs(app: App, from: Date, to: Date): Promise<LogLine[]> {
    const org = await this.org();
    const env = (await this.environments()).find((e) => e.name === app.environment);
    if (!env) return [];
    let lines: LogLine[];
    if (app.target === "cloudhub") {
      const deps = await this.client.get<{ data?: RawCh1Deployment[] }>(
        `/cloudhub/api/v2/applications/${app.id}/deployments`,
        { headers: this.envHeaders(env, org), query: { orderByDate: "DESC", limit: 1 } },
      );
      const dep = deps.data?.[0];
      if (!dep) return [];
      const recs = await this.client.get<RawCh1LogRecord[]>(
        `/cloudhub/api/v2/applications/${app.id}/deployments/${dep.deploymentId}/logs`,
        {
          headers: this.envHeaders(env, org),
          query: { startDate: from.getTime(), endDate: to.getTime(), limit: this.logLimit, descending: "true" },
        },
      );
      lines = recs.map((r) => ({
        timestamp: iso(r.event?.timestamp),
        level: level(r.event?.priority),
        message: r.event?.message ?? "",
        logger: r.event?.loggerName,
        recordId: r.recordId,
      }));
    } else {
      const base = `/amc/application-manager/api/v2/organizations/${org}/environments/${env.id}/deployments/${app.id}`;
      const specs = await this.client.get<RawCh2Spec[] | { items?: RawCh2Spec[] }>(`${base}/specs`);
      const list = Array.isArray(specs) ? specs : (specs.items ?? []);
      const spec = [...list].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))[0];
      if (!spec) return [];
      const recs = await this.client.get<RawCh2LogRecord[] | { items?: RawCh2LogRecord[] }>(
        `${base}/specs/${spec.version}/logs`,
        { query: { startTime: from.getTime(), endTime: to.getTime(), limit: this.logLimit, descending: "true" } },
      );
      const arr = Array.isArray(recs) ? recs : (recs.items ?? []);
      lines = arr.map((r) => ({
        timestamp: iso(r.timestamp),
        level: level(r.logLevel),
        message: r.message ?? "",
        logger: r.context?.logger,
      }));
    }
    // Filter client-side too: never trust the window blindly.
    return lines
      .filter((l) => {
        const t = Date.parse(l.timestamp);
        return t >= from.getTime() && t <= to.getTime();
      })
      .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  }

  // -- tools --

  async listFailures(since: Date): Promise<Failure[]> {
    const now = this.now();
    const apps = await this.listApps();
    const out: Failure[] = [];

    for (const app of apps) {
      if (app.status === "failed") {
        out.push({
          id: failureId(app.name, app.environment, { timestamp: app.lastUpdated ?? "", message: `status:${app.rawStatus}` }),
          platform: "mulesoft",
          app: app.name,
          environment: app.environment,
          timestamp: app.lastUpdated ?? now.toISOString(),
          kind: "app_down",
          summary: `App is not running (status ${app.rawStatus}).`,
          occurrences: 1,
        });
      }
    }

    const logsPerApp = await Promise.all(
      apps.map(async (app) => ({ app, lines: await this.logs(app, since, now).catch(() => [] as LogLine[]) })),
    );
    for (const { app, lines } of logsPerApp) {
      const groups = new Map<string, { first: LogLine; last: LogLine; count: number }>();
      for (const line of lines.filter((l) => l.level === "ERROR")) {
        const key = signature(line);
        const g = groups.get(key);
        if (g) {
          g.count++;
          g.last = line;
        } else groups.set(key, { first: line, last: line, count: 1 });
      }
      for (const g of groups.values()) {
        out.push({
          id: failureId(app.name, app.environment, g.last),
          platform: "mulesoft",
          app: app.name,
          environment: app.environment,
          timestamp: g.last.timestamp,
          kind: "error_log",
          summary: summarize(g.last.message),
          errorType: errorType(g.last.message),
          occurrences: g.count,
        });
      }
    }
    return out.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  }

  async explainFailure(appName: string, id: string): Promise<Explanation> {
    const apps = await this.listApps();
    const matches = apps.filter((a) => a.name === appName || a.id === appName);
    if (matches.length === 0) throw new AnypointError(`No app named "${appName}" was found.`);
    const now = this.now();

    for (const app of matches) {
      // App-level failure (not running)
      const downId = failureId(app.name, app.environment, { timestamp: app.lastUpdated ?? "", message: `status:${app.rawStatus}` });
      const lookback = new Date(now.getTime() - 7 * 24 * 3600_000);
      const lines = await this.logs(app, lookback, now).catch(() => [] as LogLine[]);

      if (id === downId) {
        const errors = lines.filter((l) => l.level === "ERROR");
        const evidence = errors.slice(-5);
        const text = evidence.map((l) => l.message).join("\n") || `status ${app.rawStatus}`;
        const cause = classify(text);
        return {
          failure: {
            id,
            platform: "mulesoft",
            app: app.name,
            environment: app.environment,
            timestamp: app.lastUpdated ?? now.toISOString(),
            kind: "app_down",
            summary: `App is not running (status ${app.rawStatus}).`,
            occurrences: 1,
          },
          cause: cause.category === "unknown" ? classify(`deployment failed ${app.rawStatus}`) : cause,
          location: evidence.map((l) => location(l.message)).find(Boolean),
          downstream: evidence.map((l) => downstreamHost(l.message)).find(Boolean),
          evidence,
        };
      }

      const idx = lines.findIndex((l) => l.level === "ERROR" && failureId(app.name, app.environment, l) === id);
      if (idx === -1) continue;
      const hit = lines[idx]!;
      const sig = signature(hit);
      const occurrences = lines.filter((l) => l.level === "ERROR" && signature(l) === sig).length;
      const evidence = lines.slice(Math.max(0, idx - 4), idx + 3);
      return {
        failure: {
          id,
          platform: "mulesoft",
          app: app.name,
          environment: app.environment,
          timestamp: hit.timestamp,
          kind: "error_log",
          summary: summarize(hit.message),
          errorType: errorType(hit.message),
          occurrences,
        },
        cause: classify(hit.message),
        location: location(hit.message),
        downstream: downstreamHost(hit.message),
        evidence,
      };
    }
    throw new AnypointError(
      `Failure ${id} was not found for "${appName}" in the last 7 days. Run list_failures again to get a fresh id.`,
    );
  }

  async healthCheck(): Promise<HealthReport> {
    const envs = await this.environments();
    const apps = await this.listApps();
    const summary = { total: apps.length, running: 0, stopped: 0, failed: 0, deploying: 0, unknown: 0 };
    for (const a of apps) summary[a.status]++;
    const attention: string[] = [];
    for (const a of apps) {
      const env = envs.find((e) => e.name === a.environment);
      if (a.status === "failed") attention.push(`${a.name} (${a.environment}) is failed: ${a.rawStatus}.`);
      else if (a.status === "stopped" && env?.production) attention.push(`${a.name} (${a.environment}) is stopped in production.`);
      else if (a.status === "deploying") attention.push(`${a.name} (${a.environment}) is mid-deploy.`);
    }
    return {
      platform: "mulesoft",
      checkedAt: this.now().toISOString(),
      summary,
      environments: envs.map((e) => ({
        name: e.name,
        production: e.production,
        apps: apps.filter((a) => a.environment === e.name),
      })),
      attention,
    };
  }

  private async apiInstances(): Promise<ApiInstanceInfo[]> {
    const org = await this.org();
    const envs = await this.environments();
    const out: ApiInstanceInfo[] = [];
    for (const env of envs) {
      const res = await this.client
        .get<{ assets?: RawApiAsset[] }>(`/apimanager/api/v1/organizations/${org}/environments/${env.id}/apis`)
        .catch(() => ({ assets: [] as RawApiAsset[] }));
      for (const asset of res.assets ?? []) {
        for (const api of asset.apis ?? []) {
          const pol = await this.client
            .get<RawPolicy[] | { policies?: RawPolicy[] }>(
              `/apimanager/api/v1/organizations/${org}/environments/${env.id}/apis/${api.id}/policies`,
            )
            .catch(() => [] as RawPolicy[]);
          const list = Array.isArray(pol) ? pol : (pol.policies ?? []);
          out.push({
            id: String(api.id),
            name: api.instanceLabel || asset.exchangeAssetName || asset.assetId || api.assetId || String(api.id),
            environment: env.name,
            production: env.production,
            status: api.status,
            policies: list.map((p) => p.template?.assetId ?? p.assetId ?? p.policyTemplateId ?? "unknown"),
          });
        }
      }
    }
    return out;
  }

  async audit(): Promise<AuditReport> {
    const [envs, apps, apis] = await Promise.all([this.environments(), this.listApps(), this.apiInstances()]);
    const findings = [...auditApps(apps, envs), ...auditApis(apis, apps)];
    const rank = { high: 0, medium: 1, low: 2 } as const;
    findings.sort((a, b) => rank[a.severity] - rank[b.severity]);
    const counts = { high: 0, medium: 0, low: 0 };
    for (const f of findings) counts[f.severity]++;
    return { platform: "mulesoft", checkedAt: this.now().toISOString(), counts, findings };
  }

  async searchAssets(query: string, limit = 20): Promise<Asset[]> {
    const org = await this.org();
    const res = await this.client.get<RawExchangeAsset[]>("/exchange/api/v2/assets/search", {
      query: { search: query, organizationIds: org, limit },
    });
    const base = this.client.baseUrl;
    return res.slice(0, limit).map((a) => ({
      platform: "mulesoft",
      id: `${a.groupId}/${a.assetId}`,
      name: a.name ?? a.assetId,
      type: a.type ?? "unknown",
      version: a.version,
      description: a.description,
      url: `${base}/exchange/${a.groupId}/${a.assetId}/`,
    }));
  }
}
