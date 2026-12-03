import { describe, expect, it } from "vitest";
import { AnypointClient, configFromEnv, ConfigError } from "../src/adapters/mulesoft/client.js";

const cfg = { clientId: "my-client-id", clientSecret: "super-secret-xyz", baseUrl: "https://anypoint.mulesoft.com", environments: [] };

describe("configFromEnv", () => {
  it("needs id and secret", () => {
    expect(() => configFromEnv({})).toThrow(ConfigError);
    expect(() => configFromEnv({ ANYPOINT_CLIENT_ID: "a" })).toThrow(/ANYPOINT_CLIENT_SECRET/);
  });
  it("reads optional settings", () => {
    const c = configFromEnv({
      ANYPOINT_CLIENT_ID: "a",
      ANYPOINT_CLIENT_SECRET: "b",
      ANYPOINT_BASE_URL: "https://eu1.anypoint.mulesoft.com/",
      ANYPOINT_ENVIRONMENTS: "Production, Sandbox",
    });
    expect(c.baseUrl).toBe("https://eu1.anypoint.mulesoft.com");
    expect(c.environments).toEqual(["Production", "Sandbox"]);
  });
});

describe("AnypointClient", () => {
  it("caches the token", async () => {
    let tokenCalls = 0;
    const client = new AnypointClient(cfg, async (url) => {
      if (url.endsWith("/oauth2/token")) {
        tokenCalls++;
        return new Response(JSON.stringify({ access_token: "tok-abcdef", expires_in: 3600 }));
      }
      return new Response("{}");
    });
    await client.get("/a");
    await client.get("/b");
    expect(tokenCalls).toBe(1);
  });

  it("login failure never includes the secret", async () => {
    const client = new AnypointClient(cfg, async () => new Response("bad", { status: 401 }));
    const err = await client.get("/x").catch((e: Error) => e);
    expect(String(err)).toMatch(/login failed \(HTTP 401\)/);
    expect(String(err)).not.toContain(cfg.clientSecret);
  });

  it("API errors are redacted and hint at scopes", async () => {
    const client = new AnypointClient(cfg, async (url) =>
      url.endsWith("/oauth2/token")
        ? new Response(JSON.stringify({ access_token: "tok-abcdef" }))
        : new Response("no", { status: 403 }),
    );
    const err = await client.get(`/x/${cfg.clientSecret}`).catch((e: Error) => e);
    expect(String(err)).toMatch(/read scope/);
    expect(String(err)).not.toContain(cfg.clientSecret);
  });

  it("redact() scrubs secrets and bearer tokens", () => {
    const client = new AnypointClient(cfg, fetch);
    expect(client.redact(`x super-secret-xyz y Bearer abc.def`)).toBe("x [redacted] y Bearer [redacted]");
  });
});
