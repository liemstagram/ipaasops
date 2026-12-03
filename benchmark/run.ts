/**
 * iPaaS Ops benchmark: 10 tasks x 5 runs x 3 setups.
 * Logs success, time and cost for every run to a CSV.
 *
 *   npm run plan                              # write the planned rows, no API calls
 *   npm run bench -- --demo --setups ipaasops-mcp   # try it on sample data
 *   npm run bench                             # the full comparison on your org
 */
import Anthropic from "@anthropic-ai/sdk";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { runTask, type Effort, type Toolbox } from "./src/agent.js";
import { costUsd, csvHeader, csvRow, grade, SETUPS, summarize, parseCsv, type Row, type Setup, type Task } from "./src/lib.js";
import { ipaasopsToolbox, mulesoftToolbox } from "./src/setup-mcp.js";

const { values } = parseArgs({
  options: {
    model: { type: "string", default: "claude-fable-5-2" },
    effort: { type: "string", default: "medium" },
    runs: { type: "string", default: "5" },
    setups: { type: "string", default: SETUPS.join(",") },
    tasks: { type: "string" },
    out: { type: "string", default: "results/results.csv" },
    demo: { type: "boolean", default: false },
    "dry-run": { type: "boolean", default: false },
    help: { type: "boolean", default: false },
  },
});

if (values.help) {
  console.log(`Usage: npm run bench -- [options]
  --model <id>      Claude model (default claude-fable-5-2)
  --effort <level>  low | medium | high | xhigh | max (default medium)
  --runs <n>        runs per task per setup (default 5)
  --setups <list>   comma list of: ${SETUPS.join(", ")}
  --tasks <list>    comma list of task ids (default all)
  --out <file>      CSV path (default results/results.csv, overwritten)
  --demo            ipaasops-mcp answers from bundled sample data (no Anypoint)
  --dry-run         write the planned rows with blank results; no API calls`);
  process.exit(0);
}

const model = values.model!;
const effort = values.effort as Effort;
const runs = Math.max(1, parseInt(values.runs!, 10) || 5);
const setups = values.setups!.split(",").map((s) => s.trim()) as Setup[];
for (const s of setups) if (!SETUPS.includes(s)) throw new Error(`Unknown setup "${s}". Use: ${SETUPS.join(", ")}`);

const allTasks = (JSON.parse(readFileSync(new URL("./tasks.json", import.meta.url), "utf8")) as { tasks: Task[] }).tasks;
const wanted = values.tasks?.split(",").map((s) => s.trim());
const tasks = wanted ? allTasks.filter((t) => wanted.includes(t.id)) : allTasks;
if (tasks.length === 0) throw new Error("No tasks selected.");

const out = resolve(values.out!);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, csvHeader() + "\n");
const write = (row: Row) => appendFileSync(out, csvRow(row) + "\n");

async function open(setup: Setup): Promise<Toolbox> {
  if (setup === "ipaasops-mcp") return ipaasopsToolbox(values.demo!);
  if (setup === "mulesoft-mcp") return mulesoftToolbox();
  return (await import("./src/setup-computer.js")).computerToolbox();
}

const total = setups.length * tasks.length * runs;
console.log(`${values["dry-run"] ? "Plan" : "Benchmark"}: ${tasks.length} tasks x ${runs} runs x ${setups.length} setups = ${total} runs, model ${model}, effort ${effort}`);

if (values["dry-run"]) {
  for (const setup of setups) for (const task of tasks) for (let run = 1; run <= runs; run++) write({ setup, task_id: task.id, run, model, effort });
  console.log(`Wrote ${total} planned rows to ${out}`);
  process.exit(0);
}

const client = new Anthropic(); // credentials come from the environment
let done = 0;

for (const setup of setups) {
  for (const task of tasks) {
    for (let run = 1; run <= runs; run++) {
      const base: Row = { timestamp: new Date().toISOString(), setup, task_id: task.id, run, model, effort };
      let toolbox: Toolbox | undefined;
      try {
        // A fresh toolbox per run, so no run benefits from another's state.
        toolbox = await open(setup);
        const r = await runTask({ client, model, effort, prompt: task.prompt, toolbox, maxTurns: setup === "computer-use" ? 60 : 25 });
        const cost = costUsd(r.modelServed, r.usage);
        write({
          ...base,
          model_served: r.modelServed,
          success: r.stopReason === "end_turn" && grade(r.answer, task.expect),
          seconds: r.seconds.toFixed(1),
          cost_usd: cost?.toFixed(4),
          input_tokens: r.usage.input,
          output_tokens: r.usage.output,
          cache_read_tokens: r.usage.cacheRead,
          cache_write_tokens: r.usage.cacheWrite,
          turns: r.turns,
          tool_calls: r.toolCalls,
          stop_reason: r.stopReason,
        });
      } catch (e) {
        const message = e instanceof Anthropic.APIError ? `API ${e.status}: ${e.message}` : e instanceof Error ? e.message : String(e);
        write({ ...base, success: false, stop_reason: "error", error: message.slice(0, 300) });
      } finally {
        await toolbox?.close().catch(() => {});
      }
      done++;
      process.stdout.write(`\r${done}/${total} ${setup} ${task.id} run ${run}   `);
    }
  }
}

console.log(`\nWrote ${out}\n`);
for (const s of summarize(parseCsv(readFileSync(out, "utf8")))) {
  console.log(
    `${s.setup.padEnd(14)} success ${((s.successRate ?? 0) * 100).toFixed(0).padStart(3)}%   median ${s.medianSeconds?.toFixed(1) ?? "-"}s   mean cost $${s.meanCostUsd?.toFixed(4) ?? "-"}`,
  );
}
