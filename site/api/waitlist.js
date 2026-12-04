// Pro waitlist: POST /api/waitlist from the form on the home page.
// Checks the honeypot, the name and the work email, then hands the signup server-side to the
// shared site-form relay (the same one ipaasteam.com and ipaashire.com use). The relay emails it
// to the hello@ inbox, and the daily leads run adds it to the "iPaaS Ops" tab of the iPaaS Group
// sheet. Nothing is stored here, no key is needed on this site, and nothing a visitor types is
// ever logged: on a failure only the relay's status code is.
const SITE_FORM = "https://yonwzpgifiwgasuwqqua.supabase.co/functions/v1/site-form";
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const LIMITS = { name: 120, email: 200, company: 160 };
const PLATFORMS = ["MuleSoft", "Workato", "Boomi", "Other"];
const SIZES = ["1", "2–10", "11–50", "50+"];

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(body));
}

function field(body, key, max) {
  const v = body && typeof body[key] === "string" ? body[key] : "";
  return v.trim().slice(0, max);
}

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    res.setHeader("allow", "POST");
    return send(res, 405, { ok: false, error: "POST only" });
  }
  const body = req.body && typeof req.body === "object" ? req.body : {};
  // Bots fill the hidden field. Pretend it worked and drop it.
  if (field(body, "website", 200)) return send(res, 200, { ok: true });

  const v = {};
  for (const k of Object.keys(LIMITS)) v[k] = field(body, k, LIMITS[k]);
  v.platform = field(body, "platform", 20);
  v.team_size = field(body, "team_size", 20);
  if (!v.name) return send(res, 400, { ok: false, error: "Please add your name." });
  if (!EMAIL.test(v.email)) return send(res, 400, { ok: false, error: "Please check the email address." });
  if (!PLATFORMS.includes(v.platform)) return send(res, 400, { ok: false, error: "Please pick a platform." });
  if (!SIZES.includes(v.team_size)) return send(res, 400, { ok: false, error: "Please pick a team size." });
  if (!v.company) v.company = v.email.split("@").pop();

  const out = new URLSearchParams({
    "form-name": "ops-waitlist",
    name: v.name,
    email: v.email,
    company: v.company,
    platform: v.platform,
    team_size: v.team_size,
  });
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "ipaasops.com");
  try {
    const r = await fetch(SITE_FORM, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: `https://${host}` },
      body: out,
      signal: AbortSignal.timeout(8000),
    });
    if (r.status !== 303) {
      console.error(`waitlist relay ${r.status}`);
      return send(res, 502, { ok: false, error: "That did not send. Please try again." });
    }
  } catch (err) {
    console.error(`waitlist relay failed ${err && err.name}`);
    return send(res, 502, { ok: false, error: "That did not send. Please try again." });
  }
  return send(res, 200, { ok: true });
};
