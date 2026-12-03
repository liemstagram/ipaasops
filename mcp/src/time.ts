/**
 * Parse "since" values Claude is likely to send: "24h", "30m", "7d", "2w",
 * an ISO date/time, or "today"/"yesterday".
 */
export function parseSince(input: string | undefined, now: Date = new Date()): Date {
  const v = (input ?? "24h").trim().toLowerCase();
  const rel = v.match(/^(\d+(?:\.\d+)?)\s*(m|min|mins|minutes?|h|hr|hrs|hours?|d|days?|w|weeks?)$/);
  if (rel) {
    const n = parseFloat(rel[1]!);
    const unit = rel[2]![0];
    const ms = unit === "m" ? 60_000 : unit === "h" ? 3_600_000 : unit === "d" ? 86_400_000 : 604_800_000;
    return new Date(now.getTime() - n * ms);
  }
  if (v === "today") {
    const d = new Date(now);
    d.setUTCHours(0, 0, 0, 0);
    return d;
  }
  if (v === "yesterday") {
    const d = new Date(now);
    d.setUTCHours(0, 0, 0, 0);
    return new Date(d.getTime() - 86_400_000);
  }
  const t = Date.parse(input!.trim());
  if (!isNaN(t)) {
    if (t > now.getTime()) throw new Error(`"since" (${input}) is in the future.`);
    return new Date(t);
  }
  throw new Error(`Could not read "since" value "${input}". Use e.g. "24h", "7d" or an ISO time like 2026-12-01T00:00:00Z.`);
}
