/**
 * The normalized schema. Every platform adapter (MuleSoft today, Workato and
 * Boomi next) turns its own API replies into these shapes, so the tools and
 * Claude never see platform-specific JSON.
 */

export type Platform = "mulesoft";

export type AppStatus = "running" | "stopped" | "failed" | "deploying" | "unknown";

export type LogLevel = "ERROR" | "WARN" | "INFO" | "DEBUG";

export interface Environment {
  id: string;
  name: string;
  production: boolean;
}

export interface App {
  platform: Platform;
  /** Stable id inside the platform (CloudHub domain or CloudHub 2.0 deployment id). */
  id: string;
  name: string;
  environment: string;
  /** Where it runs, e.g. "cloudhub" or "cloudhub2". */
  target: string;
  status: AppStatus;
  /** The platform's own status word, kept for debugging. */
  rawStatus: string;
  runtimeVersion?: string;
  /** Workers (CloudHub) or replicas (CloudHub 2.0 / RTF). */
  workers?: number;
  workerSize?: string;
  region?: string;
  lastUpdated?: string;
}

export interface LogLine {
  timestamp: string;
  level: LogLevel;
  message: string;
  logger?: string;
  /** Platform record id when the platform gives one. */
  recordId?: string;
}

export interface Failure {
  /** Pass this to explain_failure. */
  id: string;
  platform: Platform;
  app: string;
  environment: string;
  timestamp: string;
  /** "app_down" = the app itself is not running; "error_log" = an ERROR line in its logs. */
  kind: "app_down" | "error_log";
  /** One line, plain words. */
  summary: string;
  /** e.g. "HTTP:TIMEOUT" when the platform reports one. */
  errorType?: string;
  /** How many times the same error repeated in the window. */
  occurrences: number;
}

export interface Cause {
  category: string;
  title: string;
  plainEnglish: string;
  fixes: string[];
  confidence: "high" | "medium" | "low";
}

export interface Explanation {
  failure: Failure;
  cause: Cause;
  /** Where it failed, when the log says so (flow or component). */
  location?: string;
  /** Downstream system host, when the log names one. */
  downstream?: string;
  /** The log lines just before and after the failure. */
  evidence: LogLine[];
}

export interface HealthReport {
  platform: Platform;
  checkedAt: string;
  summary: { total: number; running: number; stopped: number; failed: number; deploying: number; unknown: number };
  environments: Array<{ name: string; production: boolean; apps: App[] }>;
  /** Short plain-words list of what needs attention. */
  attention: string[];
}

export type Severity = "high" | "medium" | "low";

export interface AuditFinding {
  severity: Severity;
  check: string;
  environment: string;
  app?: string;
  api?: string;
  detail: string;
  fix: string;
}

export interface AuditReport {
  platform: Platform;
  checkedAt: string;
  counts: Record<Severity, number>;
  findings: AuditFinding[];
}

export interface Asset {
  platform: Platform;
  id: string;
  name: string;
  type: string;
  version?: string;
  description?: string;
  url?: string;
}

/** What every platform adapter must do. All methods are read-only. */
export interface PlatformAdapter {
  readonly platform: Platform;
  listFailures(since: Date): Promise<Failure[]>;
  explainFailure(app: string, id: string): Promise<Explanation>;
  healthCheck(): Promise<HealthReport>;
  audit(): Promise<AuditReport>;
  searchAssets(query: string, limit?: number): Promise<Asset[]>;
}
