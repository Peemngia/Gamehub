const { getClientIp, checkRateLimit, corsHeaders, fbFetch, verifyJWT, logSecurityEvent } = require("./_security");

exports.handler = async (event) => {
  const headers = corsHeaders(event);
  if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers };
  if (event.httpMethod !== "POST") return { statusCode: 405, headers, body: JSON.stringify({ error: "Method Not Allowed" }) };

  const ip = getClientIp(event);
  if (!checkRateLimit(`slip:${ip}`, 10, 60000)) return { statusCode: 429, headers, body: JSON.stringify({ error: "ส่งคำขอบ่อยเกินไป" }) };

  try {
    const user = verifyJWT(event);
    const { qrPayload, imageBase64 } = JSON.parse(event.body || "{}");
    if (!qrPayload && !imageBase64) return { statusCode: 400, headers, body: JSON.stringify({ error: "กรุณาแนบสลิป" }) };
    if (!process.env.SLIPOK_API_URL || !process.env.SLIPOK_API_KEY) {
      return { statusCode: 503, headers, body: JSON.stringify({ error: "ยังไม่ได้ตั้งค่า SLIPOK_API_URL / SLIPOK_API_KEY" }) };
    }

    const res = await fetch(process.env.SLIPOK_API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-authorization": process.env.SLIPOK_API_KEY },
      body: JSON.stringify({ data: qrPayload, files: imageBase64, log: true })
    });
    const result = await res.json();
    if (!result.success || !result.data) {
      await logSecurityEvent("WARN", "SLIP_INVALID", ip, `User ${user.username} invalid slip`);
      return { statusCode: 400, headers, body: JSON.stringify({ error: result.message || "สลิปไม่ถูกต้อง" }) };
    }

    const transRef = String(result.data.transRef || "").replace(/[.#$\[\]\/]/g, "_");
    const amount = Number(result.data.amount || 0);
    if (!transRef || amount <= 0) return { statusCode: 400, headers, body: JSON.stringify({ error: "ไม่พบยอดเงิน" }) };

    const dup = await fbFetch(`used_slips/${encodeURIComponent(transRef)}`);
    if (dup) {
      await logSecurityEvent("HIGH", "SLIP_REPLAY", ip, `Duplicate slip ${transRef}`);
      return { statusCode: 400, headers, body: JSON.stringify({ error: "สลิปนี้ถูกใช้งานไปแล้ว" }) };
    }

    await fbFetch(`used_slips/${encodeURIComponent(transRef)}`, "PUT", { user: user.username, amount, at: new Date().toISOString() });
    const uRow = await fbFetch(`users/${encodeURIComponent(user.username)}`);
    const newBal = Number(uRow?.balance || 0) + amount;
    await fbFetch(`users/${encodeURIComponent(user.username)}`, "PATCH", { balance: newBal });
    return { statusCode: 200, headers, body: JSON.stringify({ ok: true, amount, newBalance: newBal, transRef }) };
  } catch (err) {
    return { statusCode: 401, headers, body: JSON.stringify({ error: err.message }) };
  }
};
