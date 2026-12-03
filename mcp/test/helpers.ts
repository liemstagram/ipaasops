import { AnypointClient } from "../src/adapters/mulesoft/client.js";
import { MulesoftAdapter } from "../src/adapters/mulesoft/adapter.js";
import { DEMO_NOW, fixtureFetch, type RecordedCall } from "../src/demo.js";

export const SECRET = "s3cr3t-value-never-shown";

export function fixtureAdapter(calls: RecordedCall[] = []) {
  const client = new AnypointClient(
    { clientId: "client-id-123", clientSecret: SECRET, baseUrl: "https://anypoint.mulesoft.com", environments: [] },
    fixtureFetch(calls),
  );
  return { adapter: new MulesoftAdapter(client, { now: () => DEMO_NOW }), calls, client };
}

export const SINCE_24H = new Date(DEMO_NOW.getTime() - 24 * 3600_000);
