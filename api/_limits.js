// Shared helpers: daily per-visitor limits and saving, using the Upstash database.
// Files starting with "_" in the api folder are helpers, not pages, so Vercel doesn't serve this one.
// Limits can be changed in Vercel Environment Variables (numbers per visitor per day):
//   LIMIT_EXPLAIN (Explain in detail buttons), LIMIT_FIND (searches), LIMIT_NEEDS (top-3-reasons finder), LIMIT_FIT (your-reasons check), LIMIT_LEARN (new Just Learn write-ups), LIMIT_PRODUCT (new specific-software evaluations), LIMIT_NEWS (new news briefings), LIMIT_MEET (meeting turns),
//   LIMIT_MINUTES (meeting minutes), LIMIT_ASK (follow-up questions)

const KV_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const KV_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

const DEFAULTS = { voice: 300, explain: 40, find: 40, needs: 20, fit: 30, learn: 20, product: 20, news: 30, meet: 80, minutes: 8, ask: 25 };

async function kv(cmd) {
  if (!KV_URL || !KV_TOKEN) return null;
  try {
    const r = await fetch(KV_URL, { method: 'POST', headers: { Authorization: `Bearer ${KV_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(cmd) });
    if (!r.ok) return null;
    return (await r.json()).result;
  } catch (e) { return null; }
}
async function kvGet(key) { const v = await kv(['GET', key]); if (!v) return null; try { return JSON.parse(v); } catch (e) { return null; } }
async function kvSet(key, val, seconds) {
  if (seconds) await kv(['SET', key, JSON.stringify(val), 'EX', String(seconds)]);
  else await kv(['SET', key, JSON.stringify(val)]);
}

function visitor(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.headers['x-real-ip'] || 'unknown';
}

function isAdmin(body) {
  return !!(process.env.ADMIN_KEY && body && body.adminKey && body.adminKey === process.env.ADMIN_KEY);
}

const MESSAGES = {
  learn: "You've reached today's limit for new Just Learn write-ups. Categories already written up still open instantly, or come back tomorrow.",
  needs: "You've reached today's limit for finding software by your reasons. Come back tomorrow, or pick a department.",
  fit: "You've reached today's limit for checking your reasons. Come back tomorrow.",
  voice: "You've reached today's limit for spoken lines. The meeting keeps going as text.",
  explain: "You've reached today's limit for detailed explanations. Come back tomorrow for more.",
  find: "You've reached today's limit for searches. You can still pick a department below, or come back tomorrow.",
  product: "You've reached today's limit for new software evaluations. Ones already done still open instantly, or come back tomorrow.",
  news: "You've reached today's limit for new news briefings. Come back tomorrow for more.",
  meet: "The meeting has run long for today. Wrap up with the minutes, or come back tomorrow for another meeting.",
  minutes: "You've reached today's limit for meeting minutes. Come back tomorrow.",
  ask: "You've reached today's limit for questions. Come back tomorrow to ask more."
};

// Returns null when allowed, or a friendly message when the visitor is over today's limit.
async function overLimit(req, body, bucket) {
  if (isAdmin(body)) return null;
  if (!KV_URL || !KV_TOKEN) return null; // no database connected: no limits
  const envName = 'LIMIT_' + bucket.toUpperCase();
  const max = parseInt(process.env[envName] || DEFAULTS[bucket], 10);
  if (!max || max < 0) return null;
  const day = new Date().toISOString().slice(0, 10);
  const key = `cr:lim:${bucket}:${visitor(req)}:${day}`;
  const n = await kv(['INCR', key]);
  if (n === 1) await kv(['EXPIRE', key, '90000']);
  if (n !== null && n > max) return MESSAGES[bucket] || 'Daily limit reached. Please come back tomorrow.';
  return null;
}

module.exports = { kv, kvGet, kvSet, overLimit, isAdmin };
