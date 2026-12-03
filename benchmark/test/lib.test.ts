import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { costUsd, csvHeader, csvRow, grade, median, parseCsv, summarize, type Task } from "../src/lib.js";

describe("grade", () => {
  it("needs every pattern", () => {
    expect(grade("orders-api timed out calling SAP", ["tim(e|ed)[ -]?out", "sap"])).toBe(true);
    expect(grade("orders-api is slow", ["tim(e|ed)[ -]?out", "sap"])).toBe(false);
  });
  it("is case-insensitive and fails on empty answers", () => {
    expect(grade("OOMKilled", ["memory|oom|heap"])).toBe(true);
    expect(grade("  ", [])).toBe(false);
  });
  it("counts need a word boundary", () => {
    expect(grade("It happened 3 times.", ["\\b3\\b|\\bthree\\b"])).toBe(true);
    expect(grade("It happened 13 times.", ["\\b3\\b|\\bthree\\b"])).toBe(false);
  });
});

describe("costUsd", () => {
  it("prices Fable 5.2", () => {
    expect(costUsd("claude-fable-5-2", { input: 1_000_000, output: 100_000, cacheRead: 500_000, cacheWrite: 0 })).toBeCloseTo(8 + 4 + 0.1);
  });
  it("is undefined for unknown models", () => expect(costUsd("mystery", { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 })).toBeUndefined());
});

describe("csv", () => {
  it("round-trips quotes, commas and newlines", () => {
    const text = [csvHeader(), csvRow({ setup: "ipaasops-mcp", task_id: "t1", run: 1, success: true, error: 'bad, "very"\nbad' })].join("\n");
    const [row] = parseCsv(text);
    expect(row!.setup).toBe("ipaasops-mcp");
    expect(row!.success).toBe("true");
    expect(row!.error).toBe('bad, "very"\nbad');
  });
});

describe("summarize", () => {
  it("skips planned rows and aggregates the rest", () => {
    const rows = [
      { setup: "a", success: "true", seconds: "2", cost_usd: "0.10" },
      { setup: "a", success: "false", seconds: "4", cost_usd: "0.30" },
      { setup: "a", success: "", seconds: "", cost_usd: "" },
    ];
    expect(summarize(rows)).toEqual([{ setup: "a", runs: 2, successRate: 0.5, medianSeconds: 3, meanCostUsd: 0.2 }]);
  });
  it("median", () => {
    expect(median([])).toBeUndefined();
    expect(median([3, 1, 2])).toBe(2);
  });
});

describe("tasks.json", () => {
  const { tasks } = JSON.parse(readFileSync(new URL("../tasks.json", import.meta.url), "utf8")) as { tasks: Task[] };
  it("has 10 tasks with unique ids and valid patterns", () => {
    expect(tasks).toHaveLength(10);
    expect(new Set(tasks.map((t) => t.id)).size).toBe(10);
    for (const t of tasks) {
      expect(t.prompt.length).toBeGreaterThan(10);
      expect(t.expect.length).toBeGreaterThan(0);
      for (const p of t.expect) expect(() => new RegExp(p, "i")).not.toThrow();
    }
  });
});
