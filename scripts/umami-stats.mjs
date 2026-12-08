/**
 * Umami Cloud stats for tunetapper.com, read through the dashboard's share link
 * (the Hobby plan has no API keys). Umami is cookieless and not consent-gated,
 * so this is the full visitor count, unlike GA4.
 *
 * Usage: node --env-file-if-exists=.env.local scripts/umami-stats.mjs
 *
 * Needs UMAMI_SHARE_URL (the dashboard's share URL, https://cloud.umami.is/share/<id>).
 * Treat it as semi-private: anyone with it can read the dashboard. Never print it.
 *
 * Prints to stdout: totals for the last 30 days vs the 30 before and the last 7 days
 * vs the 7 before, top pages, referrers, countries, devices and custom events
 * (incl. support_clicked). Localhost traffic (local test builds) is excluded.
 */

const SHARE_URL = process.env.UMAMI_SHARE_URL;
if (!SHARE_URL) {
  console.error("UMAMI_SHARE_URL is not set. Add the Umami share URL to ~/.tunetapper.env or .env.local.");
  process.exit(1);
}
const shareId = SHARE_URL.match(/\/share\/([^/?#]+)/)?.[1];
if (!shareId) {
  console.error("UMAMI_SHARE_URL does not look like an Umami share URL (expected .../share/<id>).");
  process.exit(1);
}

// Umami Cloud serves the share API from a regional gateway. This account is in the EU region;
// set UMAMI_API_BASE to override (e.g. https://gateway.umami.is/api).
const API = process.env.UMAMI_API_BASE || "https://gateway-eu.umami.is/api";
const FILTER = { hostname: "neq.localhost" };
const DAY = 864e5;

async function getJson(url, headers = {}) {
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url.replace(shareId, "<share-id>")}`);
  return res.json();
}

const share = await getJson(`${API}/share/${shareId}`);
const headers = { "x-umami-share-token": share.token, "x-umami-share-context": "1" };
const site = `${API}/websites/${share.websiteId}`;

function q(path, params) {
  const u = new URL(`${site}/${path}`);
  for (const [k, v] of Object.entries({ ...params, ...FILTER })) u.searchParams.set(k, v);
  return getJson(u.toString(), headers);
}

const fmtDate = (ms) => new Date(ms).toISOString().slice(0, 10);
const pct = (a, b) => (b ? `${(((a - b) / b) * 100).toFixed(0)}%` : "n/a");
const rate = (n, d) => (d ? `${((n / d) * 100).toFixed(0)}%` : "n/a");
const avgTime = (t, v) => (v ? `${Math.round(t / v)}s` : "n/a");

const now = Date.now();
const site0 = await getJson(`${site}`, headers).catch(() => null);
const dataStart = site0?.createdAt ? Date.parse(site0.createdAt) : null;

async function totals(days) {
  const startAt = now - days * DAY;
  const s = await q("stats", { startAt, endAt: now });
  const c = s.comparison || {};
  console.log(`\n## Last ${days} days (${fmtDate(startAt)} to ${fmtDate(now)}) vs previous ${days}`);
  if (dataStart && dataStart > startAt)
    console.log(`Note: tracking started ${fmtDate(dataStart)}, so this window is partial and the comparison period is empty.`);
  console.log("| Metric | Previous | Now | Change |");
  console.log("|---|---|---|---|");
  for (const k of ["visitors", "visits", "pageviews"])
    console.log(`| ${k} | ${c[k] ?? 0} | ${s[k]} | ${pct(s[k], c[k] ?? 0)} |`);
  console.log(`| bounce rate | ${rate(c.bounces ?? 0, c.visits ?? 0)} | ${rate(s.bounces, s.visits)} | |`);
  console.log(`| avg visit time | ${avgTime(c.totaltime ?? 0, c.visits ?? 0)} | ${avgTime(s.totaltime, s.visits)} | |`);
  return startAt;
}

async function list(title, type, startAt, limit) {
  const rows = await q("metrics", { startAt, endAt: now, type, limit });
  console.log(`\n### ${title}`);
  if (!rows.length) return console.log("No data.");
  for (const r of rows) console.log(`- ${r.x || "(none)"}: ${r.y}`);
  return rows;
}

console.log(`# Umami stats (cookieless, all visitors; localhost excluded), fetched ${new Date(now).toISOString()}`);
await totals(7);
const start30 = await totals(30);

console.log(`\n## Breakdown, last 30 days`);
await list("Top pages (visitors)", "path", start30, 20);
await list("Referrers (visitors)", "referrer", start30, 15);
await list("Countries (visitors)", "country", start30, 15);
await list("Devices (visitors)", "device", start30, 10);
const events = (await list("Custom events (count)", "event", start30, 30)) || [];
const support = events.find((e) => e.x === "support_clicked")?.y ?? 0;
console.log(`\nsupport_clicked (Buy Me a Coffee), last 30 days: ${support}`);
