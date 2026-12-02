const crypto = require("crypto");
const { getClientIp, checkRateLimit, sanitizeText, corsHeaders, signJWT, fbFetch, logSecurityEvent } = require("./_security");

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
    const cleanUser = sanitizeText(username, 40).replace(/[.#$\[\]\/]/g, "_");

    if (action === "register") {
      if (!cleanUser || !password) return { statusCode: 400, headers, body: JSON.stringify({ error: "กรอกชื่อผู้ใช้และรหัสผ่าน" }) };
      const allUsers = (await fbFetch("users")) || {};
      if (allUsers[cleanUser]) return { statusCode: 400, headers, body: JSON.stringify({ error: "ชื่อผู้ใช้นี้ถูกใช้งานแล้ว" }) };

      const isFirst = Object.keys(allUsers).length === 0;
      const role = isFirst ? "admin" : "member";
      const newUser = {
        id: "u_" + cleanUser,
        username: cleanUser,
        email: sanitizeText(email, 120),
        password_hash: hashPassword(password),
        role,
        balance: 0,
        banned: false,
        created_at: new Date().toISOString().slice(0, 10)
      };
      await fbFetch(`users/${encodeURIComponent(cleanUser)}`, "PUT", newUser);
      const token = signJWT({ id: newUser.id, username: newUser.username, role: newUser.role });
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ token, user: { id: newUser.id, username: newUser.username, email: newUser.email, role: newUser.role, balance: 0 } })
      };
    }

    if (action === "login") {
      const user = await fbFetch(`users/${encodeURIComponent(cleanUser)}`);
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
    return { statusCode: 400, headers, body: JSON.stringify({ error: err.message }) };
  }
};
