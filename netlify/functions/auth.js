const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const { getClientIp, checkRateLimit, sanitizeText, corsHeaders, getSupabaseAdmin, logSecurityEvent } = require("./_security");

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.pbkdf2Sync(password, salt, 100000, 64, "sha512").toString("hex");
  return `${salt}:${derived}`;
}

function verifyPassword(password, stored) {
  const [salt, hash] = String(stored || "").split(":");
  if (!salt || !hash) return false;
  const derived = crypto.pbkdf2Sync(password, salt, 100000, 64, "sha512").toString("hex");
  return crypto.timingSafeEqual(Buffer.from(hash, "hex"), Buffer.from(derived, "hex"));
}

exports.handler = async (event) => {
  const headers = corsHeaders(event);
  if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers };
  if (event.httpMethod !== "POST") return { statusCode: 405, headers, body: JSON.stringify({ error: "Method Not Allowed" }) };

  const ip = getClientIp(event);
  if (!checkRateLimit(`auth:${ip}`, 20, 60000)) {
    return { statusCode: 429, headers, body: JSON.stringify({ error: "ส่งคำขอบ่อยเกินไป กรุณารอสักครู่" }) };
  }

  try {
    const supabase = getSupabaseAdmin();
    const { action, username, email, password } = JSON.parse(event.body || "{}");
    const cleanUser = sanitizeText(username, 40);

    if (action === "register") {
      if (!cleanUser || !password) return { statusCode: 400, headers, body: JSON.stringify({ error: "กรอกชื่อผู้ใช้และรหัสผ่าน" }) };
      const { count } = await supabase.from("users").select("*", { count: "exact", head: true });
      const role = count === 0 ? "admin" : "member";
      const password_hash = hashPassword(password);

      const { data: created, error } = await supabase
        .from("users")
        .insert({ username: cleanUser, email: sanitizeText(email, 120), password_hash, role, balance: 0 })
        .select("id, username, email, role, balance")
        .single();

      if (error) return { statusCode: 400, headers, body: JSON.stringify({ error: "ชื่อผู้ใช้นี้ถูกใช้งานแล้ว" }) };
      const token = jwt.sign({ id: created.id, username: created.username, role: created.role }, process.env.JWT_SECRET, { expiresIn: "7d" });
      return { statusCode: 200, headers, body: JSON.stringify({ token, user: created }) };
    }

    if (action === "login") {
      const { data: user } = await supabase.from("users").select("*").eq("username", cleanUser).maybeSingle();
      if (!user || !verifyPassword(password, user.password_hash)) {
        await logSecurityEvent(supabase, "WARN", "LOGIN_FAILED", ip, `Failed login for ${cleanUser}`);
        return { statusCode: 401, headers, body: JSON.stringify({ error: "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง" }) };
      }
      if (user.banned) return { statusCode: 403, headers, body: JSON.stringify({ error: "บัญชีนี้ถูกระงับการใช้งาน" }) };
      const token = jwt.sign({ id: user.id, username: user.username, role: user.role }, process.env.JWT_SECRET, { expiresIn: "7d" });
      return { statusCode: 200, headers, body: JSON.stringify({ token, user: { id: user.id, username: user.username, email: user.email, role: user.role, balance: user.balance } }) };
    }

    return { statusCode: 400, headers, body: JSON.stringify({ error: "Unknown action" }) };
  } catch (err) {
    return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) };
  }
};
