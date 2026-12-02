const crypto = require("crypto");

const rateBuckets = new Map();

function getClientIp(event) {
  return event.headers["x-nf-client-connection-ip"] || event.headers["x-forwarded-for"]?.split(",")[0]?.trim() || "unknown";
}

function checkRateLimit(key, maxReqs = 60, windowMs = 60000) {
  const now = Date.now();
  const rec = rateBuckets.get(key) || { count: 0, resetAt: now + windowMs };
  if (now > rec.resetAt) { rec.count = 0; rec.resetAt = now + windowMs; }
  rec.count += 1;
  rateBuckets.set(key, rec);
  return rec.count <= maxReqs;
}

function sanitizeText(str, maxLen = 300) {
  return String(str || "").replace(/[<>]/g, "").trim().slice(0, maxLen);
}

function corsHeaders(event) {
  const allowed = process.env.ALLOWED_ORIGIN || "*";
  const origin = event.headers.origin || allowed;
  return {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": allowed === "*" ? "*" : (origin === allowed ? origin : allowed),
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "X-Content-Type-Options": "nosniff"
  };
}

function getJwtSecret() {
  if (process.env.JWT_SECRET && process.env.JWT_SECRET.trim()) return process.env.JWT_SECRET.trim();
  if (process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return crypto.createHash("sha256").update(process.env.SUPABASE_SERVICE_ROLE_KEY).digest("hex");
  }
  throw new Error("Missing JWT_SECRET / SUPABASE_SERVICE_ROLE_KEY");
}

function b64u(buf) {
  return Buffer.from(buf).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function signJWT(payload, expiresInSec = 7 * 24 * 3600) {
  const header = b64u(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64u(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + expiresInSec }));
  const sig = b64u(crypto.createHmac("sha256", getJwtSecret()).update(`${header}.${body}`).digest());
  return `${header}.${body}.${sig}`;
}

function verifyJWT(event) {
  const auth = event.headers.authorization || event.headers.Authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : null;
  if (!token) throw new Error("UNAUTHORIZED");
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("INVALID_TOKEN");
  const [header, body, sig] = parts;
  const expected = b64u(crypto.createHmac("sha256", getJwtSecret()).update(`${header}.${body}`).digest());
  if (sig !== expected) throw new Error("INVALID_SIGNATURE");
  const decoded = JSON.parse(Buffer.from(body.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
  if (decoded.exp && decoded.exp < Math.floor(Date.now() / 1000)) throw new Error("TOKEN_EXPIRED");
  return decoded;
}

// Lightweight Supabase REST helper (works with both sb_secret_* and legacy service_role JWTs!)
async function sbFetch(path, options = {}) {
  let url = (process.env.SUPABASE_URL || "").trim().replace(/\/$/, "");
  if (url && !url.startsWith("http")) url = "https://" + url;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!url || !key) throw new Error("ยังไม่ได้ตั้งค่า SUPABASE_URL หรือ SUPABASE_SERVICE_ROLE_KEY ใน Netlify");

  const res = await fetch(`${url}/rest/v1/${path}`, {
    method: options.method || "GET",
    headers: {
      apikey: key,
      ...(key.startsWith("eyJ") ? { Authorization: `Bearer ${key}` } : {}),
      "Content-Type": "application/json",
      Prefer: options.prefer || "return=representation",
      ...(options.headers || {})
    },
    body: options.body ? JSON.stringify(options.body) : undefined
  });

  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    const msg = (data && data.message) ? data.message : `Supabase HTTP ${res.status}`;
    throw new Error(msg);
  }
  return { data, headers: res.headers };
}

async function logSecurityEvent(level, eventName, ip, detail) {
  try {
    await sbFetch("security_logs", { method: "POST", body: { level, event: eventName, ip, detail } });
  } catch {}
}

module.exports = { getClientIp, checkRateLimit, sanitizeText, corsHeaders, signJWT, verifyJWT, sbFetch, logSecurityEvent };
