/**
 * Turns a Mule error log into a likely cause, in plain words, with fixes.
 * Rules are checked in order; the first match wins.
 */
import type { Cause } from "../../schema.js";

interface Rule {
  category: string;
  match: RegExp;
  title: string;
  plainEnglish: string;
  fixes: string[];
}

const RULES: Rule[] = [
  {
    category: "missing_property",
    match: /couldn'?t (find|resolve) (configuration )?(property|placeholder)|could not find a (property|value)|unresolved placeholder/i,
    title: "Missing configuration property",
    plainEnglish:
      "The app could not start because a property it needs (often a secure or environment-specific value) is not set in this environment.",
    fixes: [
      "Add the missing property in Runtime Manager > the app > Properties (use a secure property for secrets).",
      "Check the property file name and the env/mule.env value match this environment.",
      "Redeploy after setting it.",
    ],
  },
  {
    category: "memory",
    match: /OutOfMemoryError|Java heap space|GC overhead limit|Metaspace|replica .*OOMKilled|exceeded memory/i,
    title: "Out of memory",
    plainEnglish: "The app ran out of memory, usually from loading a large payload fully into memory or a memory leak.",
    fixes: [
      "Stream large payloads (repeatable file store streams, batch jobs or foreach with smaller chunks) instead of loading them whole.",
      "Check for big caches or object stores that keep growing.",
      "If the load is real, move to a larger worker/replica size.",
    ],
  },
  {
    category: "port_conflict",
    match: /Address already in use|BindException/i,
    title: "Port already in use",
    plainEnglish: "Two listeners are trying to use the same port, so the app could not start.",
    fixes: [
      "On CloudHub use ${http.port} (8081) for HTTP and ${https.port} (8082) for HTTPS only.",
      "Make sure two HTTP listener configs don't share a port.",
    ],
  },
  {
    category: "tls",
    match: /PKIX|SSLHandshake|certificate (has )?expired|unable to find valid certification path|TLS:|handshake_failure/i,
    title: "TLS / certificate problem",
    plainEnglish: "The secure connection to the other system failed, usually an expired or untrusted certificate.",
    fixes: [
      "Check whether the other system's certificate changed or expired.",
      "Add its CA to the app's truststore (TLS context) and redeploy.",
    ],
  },
  {
    category: "unauthorized",
    match: /HTTP:UNAUTHORIZED|\b401\b|invalid_grant|INVALID_SESSION_ID|token (has )?expired|authentication failed/i,
    title: "Credentials rejected (401)",
    plainEnglish: "The other system said the app's login is no longer valid, usually an expired password, token or client secret.",
    fixes: [
      "Rotate or renew the credential for that system and update the secure property.",
      "Check if the integration user was locked, disabled or had its password reset.",
    ],
  },
  {
    category: "forbidden",
    match: /HTTP:FORBIDDEN|\b403\b|insufficient (access|privileges)/i,
    title: "Permission denied (403)",
    plainEnglish: "The app logged in fine but is not allowed to do this action.",
    fixes: ["Give the integration user or client the missing permission or scope in the target system."],
  },
  {
    category: "rate_limited",
    match: /HTTP:TOO_MANY_REQUESTS|\b429\b|rate limit|REQUEST_LIMIT_EXCEEDED|throttl/i,
    title: "Rate limited (429)",
    plainEnglish: "The other system is refusing calls because the app sent too many too fast.",
    fixes: [
      "Add an until-successful or retry with back-off around the call.",
      "Lower concurrency (maxConcurrency on the flow) or batch the calls.",
    ],
  },
  {
    category: "database",
    match: /DB:|SQLException|deadlock|ORA-\d+|duplicate key|constraint/i,
    title: "Database error",
    plainEnglish: "A database call failed (bad query, constraint, deadlock or lost connection).",
    fixes: ["Read the SQL error code in the log.", "Check the connection pool and the database's own logs at that time."],
  },
  {
    category: "timeout",
    match: /HTTP:TIMEOUT|SocketTimeoutException|Timeout exceeded|timed out|TimeoutException|response timeout/i,
    title: "Downstream timeout",
    plainEnglish: "The app called another system and gave up waiting for an answer.",
    fixes: [
      "Check whether the downstream system was slow or down at that time.",
      "Raise responseTimeout on the request only if the slowness is expected.",
      "Add a retry with back-off for short outages.",
    ],
  },
  {
    category: "downstream_unavailable",
    match: /HTTP:SERVICE_UNAVAILABLE|HTTP:BAD_GATEWAY|\b50[234]\b|Service Unavailable|Bad Gateway/i,
    title: "Downstream system unavailable (5xx)",
    plainEnglish: "The other system was up but returned a server error.",
    fixes: ["Check that system's status page or team.", "Retry with back-off; route to a dead-letter queue if it keeps failing."],
  },
  {
    category: "connectivity",
    match: /HTTP:CONNECTIVITY|Connection refused|UnknownHostException|No route to host|CONNECTIVITY|Remotely closed|Connection reset/i,
    title: "Cannot reach the other system",
    plainEnglish: "The app could not open a connection: wrong host, the system is down, or a firewall / VPN / allow-list blocks it.",
    fixes: [
      "Check the host and port in the app's properties.",
      "Check VPN, firewall or IP allow-list (CloudHub static IPs or Private Space egress).",
    ],
  },
  {
    category: "dataweave",
    match: /MULE:EXPRESSION|DataWeave|Cannot coerce|Unable to (resolve|call)|while (reading|writing)|Unexpected character|Invalid input/i,
    title: "DataWeave transformation error",
    plainEnglish: "A transformation failed because the incoming data was not the shape the mapping expected (often a null or a wrong type).",
    fixes: [
      "Look at the payload that came in at that time and compare it to the mapping.",
      "Guard optional fields with default (e.g. payload.field default \"\").",
      "Add a test case with this payload to the MUnit suite.",
    ],
  },
  {
    category: "bad_request",
    match: /APIKIT:BAD_REQUEST|VALIDATION:|HTTP:BAD_REQUEST|\b400\b|schema validation/i,
    title: "Bad input",
    plainEnglish: "A request or message did not pass validation.",
    fixes: ["Check what the caller sent against the API spec.", "Return a clear 400 so the caller can fix it."],
  },
  {
    category: "file",
    match: /SFTP:|FTP:|FILE:|No such file|ILLEGAL_PATH|FILE_LOCK/i,
    title: "File / SFTP error",
    plainEnglish: "A file read, write or move failed (missing file, wrong path, lock or permissions).",
    fixes: ["Check the path and permissions on the file server.", "Check whether another process moved or locked the file."],
  },
  {
    category: "retry_exhausted",
    match: /RETRY_EXHAUSTED|until-successful/i,
    title: "Retries ran out",
    plainEnglish: "The app retried a call several times and every try failed. The first error in the chain is the real cause.",
    fixes: ["Look at the earlier errors for the same flow to find the underlying failure."],
  },
  {
    category: "deploy",
    match: /deployment failed|failed to deploy|Application .* failed to start|DEPLOY_FAILED/i,
    title: "Deployment failed",
    plainEnglish: "The new version of the app did not start.",
    fixes: ["Read the first ERROR lines of the deployment log.", "Roll back to the last working version if this is production."],
  },
];

export function classify(text: string): Cause {
  for (const rule of RULES) {
    if (rule.match.test(text)) {
      return {
        category: rule.category,
        title: rule.title,
        plainEnglish: rule.plainEnglish,
        fixes: rule.fixes,
        confidence: "high",
      };
    }
  }
  return {
    category: "unknown",
    title: "Unrecognized error",
    plainEnglish: "This error does not match a known pattern. The log lines below are the best evidence.",
    fixes: ["Read the evidence lines and the full log around this time in Runtime Manager."],
    confidence: "low",
  };
}

/** "HTTP:TIMEOUT" etc. from Mule's standard error block. */
export function errorType(text: string): string | undefined {
  const m = text.match(/Error type\s*:\s*([A-Z0-9_-]+:[A-Z0-9_]+)/) ?? text.match(/\b((?:HTTP|MULE|DB|APIKIT|SFTP|FTP|FILE|VALIDATION|SALESFORCE|JMS|VM|EXPRESSION):[A-Z_]{3,})\b/);
  return m?.[1];
}

/** Flow / component from "Element : my-flow/processors/2 @ app:file.xml:42". */
export function location(text: string): string | undefined {
  const m = text.match(/Element\s*:\s*([^\s@]+)(?:\s*@\s*([^\s(]+))?/);
  if (!m) return undefined;
  return m[2] ? `${m[1]} (${m[2]})` : m[1];
}

export function downstreamHost(text: string): string | undefined {
  const m = text.match(/https?:\/\/([a-z0-9.-]+(?::\d+)?)/i) ?? text.match(/\bhost[=: ]+"?([a-z0-9.-]+\.[a-z]{2,})/i);
  return m?.[1];
}

/** First meaningful line of a Mule error, for one-line summaries. */
export function summarize(message: string): string {
  const msg = message.match(/Message\s*:\s*(.+)/)?.[1];
  const line = (msg ?? message.split("\n").find((l) => l.trim() && !/^\*+$/.test(l.trim())) ?? message).trim();
  const clean = line.replace(/^["']+/, "");
  return clean.length > 200 ? `${clean.slice(0, 197)}...` : clean;
}
