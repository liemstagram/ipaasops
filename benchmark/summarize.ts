/** Print a Markdown table from a results CSV: npm run summary -- [file] */
import { readFileSync } from "node:fs";
import { parseCsv, summarize } from "./src/lib.js";

const file = process.argv[2] ?? "results/results.csv";
const rows = summarize(parseCsv(readFileSync(file, "utf8")));
if (rows.length === 0) {
  console.log(`No finished runs in ${file} yet. Run: npm run bench`);
} else {
  console.log("| Setup | Runs | Success | Median time | Mean cost per task |\n|---|---|---|---|---|");
  for (const s of rows) {
    console.log(
      `| ${s.setup} | ${s.runs} | ${((s.successRate ?? 0) * 100).toFixed(0)}% | ${s.medianSeconds?.toFixed(1) ?? "-"} s | ${s.meanCostUsd === undefined ? "-" : "$" + s.meanCostUsd.toFixed(4)} |`,
    );
  }
}
