# Benchmark

Three ways for Claude to answer "what broke in MuleSoft and why?", measured the same way.

| Setup | How Claude gets the answer |
|---|---|
| `ipaasops-mcp` | This repo's MCP server |
| `mulesoft-mcp` | MuleSoft's own MCP server |
| `computer-use` | Claude Computer Use clicking through the Anypoint web console |

**10 tasks × 5 runs × 3 setups = 150 runs.** Every run logs success, seconds and cost to `results/results.csv`. Default model: `claude-fable-5-2`.

## Run it

```bash
cd ../mcp && npm install && npm run build      # build the server once
cd ../benchmark && npm install
cp .env.example .env                           # fill in, then: set -a; source .env; set +a
npm run bench
```

Useful variations:

```bash
npm run plan                                        # write the 150 planned rows, no API calls
npm run bench -- --demo --setups ipaasops-mcp       # sample data, needs only a Claude API key
npm run bench -- --runs 1 --tasks t02-orders-root-cause
npm run bench -- --model claude-opus-5-5 --effort high --out results/opus.csv
npm run summary                                     # Markdown table from the CSV
```

## Before a real run

1. **Edit `tasks.json` for your org.** The `expect` patterns are the true answers for the bundled demo org. For a fair comparison on your org, replace them with your org's true answers. All three setups are graded by the same patterns.
2. **MuleSoft's MCP server.** The default start command is `npx -y @mulesoft/mcp-server start`, using the same `ANYPOINT_CLIENT_ID` / `ANYPOINT_CLIENT_SECRET`. Check MuleSoft's docs for the current command and set `MULESOFT_MCP_COMMAND` if it differs (for the hosted Platform MCP server, something like `npx -y mcp-remote <its URL>`).
3. **Computer Use.** Run `npm run login` once and sign in to Anypoint in the window that opens. Use a **read-only Anypoint user**: computer use can click anything that user can. Set `BENCH_HEADED=1` to watch it work.

## How it's measured

- **Success:** the run ended normally and the final answer matches every `expect` pattern for the task.
- **Time:** wall-clock seconds from the first request to the final answer, tool calls included.
- **Cost:** tokens × list price for the model that served the run (input, output, cache reads, cache writes). Prices are in `src/lib.ts`.
- Same model, same system prompt, same effort for all three. Each run starts fresh. Turn limit: 25 (MCP setups), 60 (computer use).
- Requests opt in to Claude's server-side fallback, so a false-positive safety decline doesn't sink a run. The `model_served` column shows which model answered.

## Cost warning

A full run makes a few hundred Claude API calls. Computer use is the expensive part (many screenshots per task). Try `--runs 1` first.
