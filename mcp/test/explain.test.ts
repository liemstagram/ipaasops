import { describe, expect, it } from "vitest";
import { classify, downstreamHost, errorType, location, summarize } from "../src/adapters/mulesoft/explain.js";

describe("classify", () => {
  it.each([
    ["Error type : HTTP:TIMEOUT\nTimeout exceeded", "timeout"],
    ["HTTP:UNAUTHORIZED INVALID_SESSION_ID", "unauthorized"],
    ["HTTP:FORBIDDEN", "forbidden"],
    ["HTTP:TOO_MANY_REQUESTS", "rate_limited"],
    ["HTTP:SERVICE_UNAVAILABLE", "downstream_unavailable"],
    ["java.net.UnknownHostException: erp.internal", "connectivity"],
    ["MULE:EXPRESSION Cannot coerce Null (null) to String", "dataweave"],
    ["java.lang.OutOfMemoryError: Java heap space", "memory"],
    ["Couldn't find configuration property value for key ${db.password}", "missing_property"],
    ["java.net.BindException: Address already in use", "port_conflict"],
    ["PKIX path building failed: unable to find valid certification path", "tls"],
    ["DB:CONNECTIVITY java.sql.SQLException", "database"],
    ["APIKIT:BAD_REQUEST required key [id] not found", "bad_request"],
    ["SFTP:FILE_DOESNT_EXIST No such file", "file"],
    ["MULE:RETRY_EXHAUSTED", "retry_exhausted"],
  ])("%s -> %s", (text, category) => expect(classify(text).category).toBe(category));

  it("falls back to unknown with low confidence", () => {
    const c = classify("something odd happened");
    expect(c.category).toBe("unknown");
    expect(c.confidence).toBe("low");
  });

  it("always gives at least one fix", () => {
    for (const t of ["HTTP:TIMEOUT", "Java heap space", "???"]) expect(classify(t).fixes.length).toBeGreaterThan(0);
  });
});

describe("parsing a Mule error block", () => {
  const block = `
********************************************************************************
Message               : HTTP POST on resource 'https://sap.acme.example:8443/orders' failed: Timeout exceeded.
Element               : post-order-flow/processors/3 @ orders-api:sap.xml:58 (Request to SAP)
Error type            : HTTP:TIMEOUT
********************************************************************************`;
  it("error type", () => expect(errorType(block)).toBe("HTTP:TIMEOUT"));
  it("location", () => expect(location(block)).toBe("post-order-flow/processors/3 (orders-api:sap.xml:58)"));
  it("downstream host", () => expect(downstreamHost(block)).toBe("sap.acme.example:8443"));
  it("summary is the Message line", () =>
    expect(summarize(block)).toBe("HTTP POST on resource 'https://sap.acme.example:8443/orders' failed: Timeout exceeded."));
  it("summary is capped", () => expect(summarize("x".repeat(500)).length).toBe(200));
});
