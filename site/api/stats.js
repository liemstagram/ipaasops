// Public visitor counts for the bar at the top of the page.
// Reads DataFast with the website API key in DATAFAST_API_KEY (set in Vercel, never in this repo).
// Returns zeros when the key is missing or DataFast fails, and the page hides the counter then.
const API = "https://datafa.st/api/v1/analytics";

async function visitors(path, key) {
  try {
    const res = await fetch(`${API}/${path}`, {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) {
      console.log(`datafast ${path} ${res.status}`);
      return 0;
    }
    const body = await res.json();
    const row = Array.isArray(body.data) ? body.data[0] : body.data;
    return Number(row && row.visitors) || 0;
  } catch (err) {
    console.log(`datafast ${path} failed ${err && err.name}`);
    return 0;
  }
}

module.exports = async (req, res) => {
  const key = process.env.DATAFAST_API_KEY;
  const [online, total] = key
    ? await Promise.all([visitors("realtime", key), visitors("overview?fields=visitors", key)])
    : [0, 0];
  res.setHeader("content-type", "application/json");
  res.setHeader("cache-control", "public, max-age=30, s-maxage=30");
  res.status(200).send(JSON.stringify({ online, total }));
};
