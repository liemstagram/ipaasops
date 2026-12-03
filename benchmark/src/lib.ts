/** Pure helpers: grading, cost, CSV. No network. */

export interface Task {
  id: string;
  prompt: string;
  /** Case-insensitive regexes. The answer must match all of them. */
  expect: string[];
}

export const SETUPS = ["ipaasops-mcp", "mulesoft-mcp", "computer-use"] as const;
export type Setup = (typeof SETUPS)[number];

export interface UsageTotals {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/** USD per million tokens. Cache write = 5-minute writes. */
export const PRICES: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
};

/** Cost in USD, or undefined when the model's prices aren't in the table. */
export function costUsd(model: string, u: UsageTotals): number | undefined {
  const p = PRICES[model];
  if (!p) return undefined;
  return (u.input * p.input + u.output * p.output + u.cacheRead * p.cacheRead + u.cacheWrite * p.cacheWrite) / 1_000_000;
}

export function grade(answer: string, expect: string[]): boolean {
  if (!answer.trim()) return false;
  return expect.every((pattern) => new RegExp(pattern, "i").test(answer));
}

export const CSV_COLUMNS = [
  "timestamp",
  "setup",
  "task_id",
  "run",
  "model",
  "model_served",
  "effort",
  "success",
  "seconds",
  "cost_usd",
  "input_tokens",
  "output_tokens",
  "cache_read_tokens",
  "cache_write_tokens",
  "turns",
  "tool_calls",
  "stop_reason",
  "error",
] as const;

export type Row = Partial<Record<(typeof CSV_COLUMNS)[number], string | number | boolean>>;

function cell(v: string | number | boolean | undefined): string {
  if (v === undefined) return "";
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function csvHeader(): string {
  return CSV_COLUMNS.join(",");
}

export function csvRow(row: Row): string {
  return CSV_COLUMNS.map((c) => cell(row[c])).join(",");
}

export function parseCsv(text: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let cur: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      cur.push(field);
      field = "";
    } else if (ch === "\n") {
      cur.push(field);
      rows.push(cur);
      cur = [];
      field = "";
    } else if (ch !== "\r") field += ch;
  }
  if (field || cur.length) {
    cur.push(field);
    rows.push(cur);
  }
  const [head, ...body] = rows;
  if (!head) return [];
  return body.filter((r) => r.some((c) => c !== "")).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}

export function median(xs: number[]): number | undefined {
  if (xs.length === 0) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export interface SetupSummary {
  setup: string;
  runs: number;
  successRate?: number;
  medianSeconds?: number;
  meanCostUsd?: number;
}

/** One line per setup. Rows without a result (dry-run plans) are ignored. */
export function summarize(rows: Array<Record<string, string>>): SetupSummary[] {
  const bySetup = new Map<string, Array<Record<string, string>>>();
  for (const r of rows) {
    if (r.success !== "true" && r.success !== "false") continue;
    const list = bySetup.get(r.setup ?? "") ?? [];
    list.push(r);
    bySetup.set(r.setup ?? "", list);
  }
  return [...bySetup.entries()].map(([setup, rs]) => {
    const costs = rs.map((r) => parseFloat(r.cost_usd ?? "")).filter((n) => !isNaN(n));
    return {
      setup,
      runs: rs.length,
      successRate: rs.filter((r) => r.success === "true").length / rs.length,
      medianSeconds: median(rs.map((r) => parseFloat(r.seconds ?? "")).filter((n) => !isNaN(n))),
      meanCostUsd: costs.length ? costs.reduce((a, b) => a + b, 0) / costs.length : undefined,
    };
  });
}
