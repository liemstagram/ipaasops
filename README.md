# iPaaS Ops

**Ask Claude what broke in MuleSoft. Get the answer in seconds.**

iPaaS Ops is an open-source [MCP](https://modelcontextprotocol.io) server that gives Claude read-only access to your Anypoint Platform. Ask "what broke last night and why?" and Claude reads the app statuses and logs, names the likely cause, and suggests a fix.

Site: [ipaasops.com](https://ipaasops.com) · Need it run for you? → [ipaasteam.com](https://ipaasteam.com)

## Install

```bash
git clone https://github.com/liemstagram/ipaasops && cd ipaasops/mcp
npm install && npm run build
claude mcp add --env ANYPOINT_CLIENT_ID=your-id --env ANYPOINT_CLIENT_SECRET=your-secret ipaasops -- node "$PWD/dist/index.js"
```

Then ask Claude: *"What broke in MuleSoft in the last 24 hours?"*

No Anypoint account handy? Try it on built-in sample data: swap the two `--env` flags for `--env IPAASOPS_DEMO=1`.

<details>
<summary>Claude Desktop, Cursor and other MCP clients</summary>

```json
{
  "mcpServers": {
    "ipaasops": {
      "command": "node",
      "args": ["/full/path/to/ipaasops/mcp/dist/index.js"],
      "env": {
        "ANYPOINT_CLIENT_ID": "your-id",
        "ANYPOINT_CLIENT_SECRET": "your-secret"
      }
    }
  }
}
```
</details>

## Tools

All five tools are read-only (`readOnlyHint: true`). There are no deploy, restart or edit tools, on purpose.

| Tool | What it answers |
|---|---|
| `list_failures(since)` | What broke? Apps that are down, plus ERROR logs since a time (`"24h"`, `"7d"`, or an ISO time). Repeats are grouped with a count. |
| `explain_failure(app, id)` | Why? The likely cause in plain words, where it failed, the downstream system, fixes, and the log lines around it. |
| `health_check()` | Is everything up? Every app in every environment with status, runtime version and workers. |
| `audit()` | What is risky? Old or out-of-support runtimes, single-worker production apps, APIs with no policies or no auth policy. |
| `search_assets(query)` | What do we have? Searches Anypoint Exchange. |

## Set up the Anypoint connected app

1. In Anypoint, open **Access Management → Connected Apps → Create app → App acts on its own behalf (client credentials)**.
2. Give it read-only scopes only:
   - Runtime Manager: *Read Applications*, plus the log viewing scope for CloudHub and CloudHub 2.0
   - API Manager: *View APIs Configuration*, *View Policies*
   - Exchange: *Exchange Viewer*
   - General: *View Environment*, *View Organization*
3. Put the id and secret in the environment variables above.

| Variable | Needed | What it does |
|---|---|---|
| `ANYPOINT_CLIENT_ID`, `ANYPOINT_CLIENT_SECRET` | yes | The connected app. |
| `ANYPOINT_BASE_URL` | no | Default `https://anypoint.mulesoft.com`. EU: `https://eu1.anypoint.mulesoft.com`. |
| `ANYPOINT_ORG_ID` | no | Defaults to the connected app's org. |
| `ANYPOINT_ENVIRONMENTS` | no | Comma list such as `Production,Sandbox`. Default is every environment the app can see. |
| `IPAASOPS_DEMO` | no | `1` answers from bundled sample data. No Anypoint calls. |

## Safe by design

- **Read-only.** The server can only send GET requests, plus the one OAuth login call. A test fails the build if that ever changes.
- **Secrets stay in env.** Credentials are read from environment variables, never written to disk, never logged, and scrubbed from error messages.
- **Runs on your machine.** Your Anypoint data goes from Anypoint to your MCP client. Nothing is sent to us.

## How it's built

```
mcp/
  src/
    index.ts              stdio entry point
    server.ts             the 5 MCP tools
    schema.ts             normalized shapes: App, Failure, Explanation, HealthReport, AuditFinding, Asset
    adapters/
      index.ts            picks the adapters that have credentials
      mulesoft/
        client.ts         Anypoint login + GET
        adapter.ts        Anypoint replies -> normalized shapes
        explain.ts        log text -> likely cause + fixes
        audit.ts          best-practice checks
  fixtures/mulesoft/      recorded Anypoint API replies used by tests and demo mode
  test/                   vitest
benchmark/                10 tasks x 5 runs x 3 setups -> CSV
site/                     ipaasops.com (static HTML)
```

Tools only talk to the normalized schema, so adding a platform means adding one folder under `adapters/` that implements `PlatformAdapter`.

Anypoint APIs used (all GET): Access Management (`/accounts/api/me`, environments), CloudHub (`/cloudhub/api/v2/applications`, deployments, logs), Application Manager for CloudHub 2.0 and Runtime Fabric (`/amc/application-manager/api/v2/.../deployments`, specs, logs), API Manager (`/apimanager/api/v1/.../apis`, policies) and Exchange (`/exchange/api/v2/assets/search`).

> v1 is built and tested against recorded fixtures that follow Anypoint's documented response shapes. If a call fails against your org, please [open an issue](https://github.com/liemstagram/ipaasops/issues) with the endpoint and status code (never your credentials).

## Develop

```bash
cd mcp
npm install
npm test          # vitest, runs on fixtures, no Anypoint needed
npm run build
```

## Benchmark

[`benchmark/`](benchmark/) compares three ways for Claude to answer the same 10 questions, 5 runs each: this MCP server, MuleSoft's own MCP server, and Claude Computer Use on the Anypoint web console. It logs success, time and cost to a CSV. Results will be published on [ipaasops.com](https://ipaasops.com).

## Roadmap

- **Now:** MuleSoft (CloudHub, CloudHub 2.0, Runtime Fabric, API Manager, Exchange)
- **Next:** Workato
- **Next:** Boomi

## Need it run for you?

iPaaS Ops tells you what broke. [iPaaS Team](https://ipaasteam.com) fixes it: 7 AI agents and one certified MuleSoft architect, for one flat fee. → [ipaasteam.com](https://ipaasteam.com)

## License

MIT. Not affiliated with or endorsed by Salesforce or MuleSoft. MuleSoft and Anypoint Platform are trademarks of Salesforce, Inc.
