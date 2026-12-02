const jwt = require("jsonwebtoken");
const { createClient } = require("@supabase/supabase-js");

// In-memory rate limit bucket per warm container
const rateBuckets = new Map();

function getClientIp(event) {
  return event.headers["x-nf-client-connection-ip"] || event.headers["x-forwarded-for"]?.split(",")[0]?.trim() || "unknown";
}

function checkRateLimit(key, maxReqs = 30, windowMs = 60000) {
  const now = Date.now();
  const rec = rateBuckets.get(key) || { count: 0, resetAt: now + windowMs };
  if (now > rec.resetAt) {
    rec.count = 0;
    rec.resetAt = now + windowMs;
  }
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
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "X-Content-Type-Options": "nosniff"
  };
}

function getSupabaseAdmin() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("Supabase environment variables are not configured");
  }
  return createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
}

function verifyJWT(event) {
  const auth = event.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : null;
  if (!token) throw new Error("UNAUTHORIZED");
  return jwt.verify(token, process.env.JWT_SECRET);
}

async function logSecurityEvent(supabase, level, eventName, ip, detail) {
  try {
    await supabase.from("security_logs").insert({ level, event: eventName, ip, detail });
  } catch {}
}

module.exports = { getClientIp, checkRateLimit, sanitizeText, corsHeaders, getSupabaseAdmin, verifyJWT, logSecurityEvent };
