/**
 * Anypoint Platform HTTP client. Read-only by design:
 * the only non-GET call it can make is the OAuth token request.
 * Credentials come from env vars and are never logged or returned.
 */

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface AnypointConfig {
  clientId: string;
  clientSecret: string;
  baseUrl: string;
  orgId?: string;
  /** Only these environment names are checked (case-insensitive). Empty = all. */
  environments: string[];
}

export class ConfigError extends Error {}

export class AnypointError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): AnypointConfig {
  const clientId = env.ANYPOINT_CLIENT_ID?.trim();
  const clientSecret = env.ANYPOINT_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new ConfigError(
      "Set ANYPOINT_CLIENT_ID and ANYPOINT_CLIENT_SECRET (an Anypoint connected app with read-only scopes). Or set IPAASOPS_DEMO=1 to try it on sample data.",
    );
  }
  return {
    clientId,
    clientSecret,
    baseUrl: (env.ANYPOINT_BASE_URL?.trim() || "https://anypoint.mulesoft.com").replace(/\/+$/, ""),
    orgId: env.ANYPOINT_ORG_ID?.trim() || undefined,
    environments: (env.ANYPOINT_ENVIRONMENTS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  };
}

export class AnypointClient {
  private token?: { value: string; expiresAt: number };

  constructor(
    private readonly config: AnypointConfig,
    private readonly fetchImpl: FetchLike = fetch,
  ) {}

  get baseUrl(): string {
    return this.config.baseUrl;
  }

  get configuredOrgId(): string | undefined {
    return this.config.orgId;
  }

  get environmentFilter(): string[] {
    return this.config.environments;
  }

  /** Remove anything secret from a string before it can reach a log or Claude. */
  redact(text: string): string {
    let out = text;
    for (const secret of [this.config.clientSecret, this.config.clientId, this.token?.value]) {
      if (secret && secret.length >= 4) out = out.split(secret).join("[redacted]");
    }
    return out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/g, "Bearer [redacted]");
  }

  private async accessToken(): Promise<string> {
    if (this.token && Date.now() < this.token.expiresAt - 60_000) return this.token.value;
    const res = await this.fetchImpl(`${this.config.baseUrl}/accounts/api/v2/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        grant_type: "client_credentials",
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
      }),
    });
    if (!res.ok) {
      throw new AnypointError(
        `Anypoint login failed (HTTP ${res.status}). Check the connected app id/secret and that it uses client credentials.`,
        res.status,
      );
    }
    const body = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!body.access_token) throw new AnypointError("Anypoint login returned no access token.");
    this.token = { value: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000 };
    return this.token.value;
  }

  /** GET a JSON resource. The only data call this client exposes. */
  async get<T>(
    path: string,
    opts: { query?: Record<string, string | number | undefined>; headers?: Record<string, string> } = {},
  ): Promise<T> {
    const url = new URL(this.config.baseUrl + path);
    for (const [k, v] of Object.entries(opts.query ?? {})) {
      if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
    }
    const token = await this.accessToken();
    const res = await this.fetchImpl(url.toString(), {
      method: "GET",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...opts.headers },
    });
    if (!res.ok) {
      const hint =
        res.status === 401 || res.status === 403
          ? " The connected app may be missing a read scope for this call."
          : "";
      throw new AnypointError(this.redact(`Anypoint GET ${path} failed (HTTP ${res.status}).${hint}`), res.status);
    }
    return (await res.json()) as T;
  }
}
