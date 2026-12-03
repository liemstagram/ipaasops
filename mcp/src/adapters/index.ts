import type { PlatformAdapter } from "../schema.js";
import { DEMO_NOW, fixtureFetch } from "../demo.js";
import { AnypointClient, configFromEnv, type FetchLike } from "./mulesoft/client.js";
import { MulesoftAdapter } from "./mulesoft/adapter.js";

/**
 * Builds the adapters that have credentials. v1 ships MuleSoft only;
 * Workato and Boomi plug in here later behind the same PlatformAdapter shape.
 */
export function loadAdapters(env: NodeJS.ProcessEnv = process.env, fetchImpl?: FetchLike): PlatformAdapter[] {
  if (env.IPAASOPS_DEMO === "1" || env.IPAASOPS_DEMO === "true") {
    const client = new AnypointClient(
      { clientId: "demo", clientSecret: "demo", baseUrl: "https://anypoint.mulesoft.com", environments: [] },
      fetchImpl ?? fixtureFetch(),
    );
    return [new MulesoftAdapter(client, { now: () => DEMO_NOW })];
  }
  return [new MulesoftAdapter(new AnypointClient(configFromEnv(env), fetchImpl))];
}
