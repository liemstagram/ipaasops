import { describe, expect, it } from "vitest";
import { parseSince } from "../src/time.js";

const now = new Date("2026-12-03T12:00:00Z");

describe("parseSince", () => {
  it("defaults to 24h", () => expect(parseSince(undefined, now).toISOString()).toBe("2026-12-02T12:00:00.000Z"));
  it.each([
    ["30m", "2026-12-03T11:30:00.000Z"],
    ["6h", "2026-12-03T06:00:00.000Z"],
    ["7d", "2026-11-26T12:00:00.000Z"],
    ["1w", "2026-11-26T12:00:00.000Z"],
    ["2 hours", "2026-12-03T10:00:00.000Z"],
    ["today", "2026-12-03T00:00:00.000Z"],
    ["yesterday", "2026-12-02T00:00:00.000Z"],
    ["2026-12-01T00:00:00Z", "2026-12-01T00:00:00.000Z"],
  ])("%s", (input, expected) => expect(parseSince(input, now).toISOString()).toBe(expected));
  it("rejects junk", () => expect(() => parseSince("whenever", now)).toThrow(/Could not read/));
  it("rejects the future", () => expect(() => parseSince("2027-01-01T00:00:00Z", now)).toThrow(/future/));
});
