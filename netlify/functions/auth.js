const crypto = require("crypto");
const { getClientIp, checkRateLimit, sanitizeText, corsHeaders, signJWT, sbFetch, logSecurityEvent } = require("./_security");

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
  if (!checkRateLimit(`auth:${ip}`, 30, 60000)) {
    return { statusCode: 429, headers, body: JSON.stringify({ error: "ส่งคำขอบ่อยเกินไป กรุณารอสักครู่" }) };
  }

  try {
    const { action, username, email, password } = JSON.parse(event.body || "{}");
    const cleanUser = sanitizeText(username, 40);

    if (action === "register") {
      if (!cleanUser || !password) return { statusCode: 400, headers, body: JSON.stringify({ error: "กรอกชื่อผู้ใช้และรหัสผ่าน" }) };

      // Check if any user exists -> first user becomes admin
      const { data: existingUsers } = await sbFetch("users?select=id&limit=1");
      const role = (!existingUsers || existingUsers.length === 0) ? "admin" : "member";
      const password_hash = hashPassword(password);

      const { data: createdArr } = await sbFetch("users", {
        method: "POST",
        body: { username: cleanUser, email: sanitizeText(email, 120), password_hash, role, balance: 0 }
      });
      const created = Array.isArray(createdArr) ? createdArr[0] : createdArr;
      const token = signJWT({ id: created.id, username: created.username, role: created.role });
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ token, user: { id: created.id, username: created.username, email: created.email, role: created.role, balance: Number(created.balance || 0) } })
      };
    }

    if (action === "login") {
      const { data: rows } = await sbFetch(`users?username=eq.${encodeURIComponent(cleanUser)}&limit=1`);
      const user = rows && rows[0];
      if (!user || !verifyPassword(password, user.password_hash)) {
        await logSecurityEvent("WARN", "LOGIN_FAILED", ip, `Failed login for ${cleanUser}`);
        return { statusCode: 401, headers, body: JSON.stringify({ error: "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง" }) };
      }
      if (user.banned) return { statusCode: 403, headers, body: JSON.stringify({ error: "บัญชีนี้ถูกระงับการใช้งาน" }) };
      const token = signJWT({ id: user.id, username: user.username, role: user.role });
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ token, user: { id: user.id, username: user.username, email: user.email, role: user.role, balance: Number(user.balance || 0) } })
      };
    }

    return { statusCode: 400, headers, body: JSON.stringify({ error: "Unknown action" }) };
  } catch (err) {
    const msg = err.message.includes("duplicate") ? "ชื่อผู้ใช้นี้ถูกใช้งานแล้ว" : err.message;
    return { statusCode: 400, headers, body: JSON.stringify({ error: msg }) };
  }
};
