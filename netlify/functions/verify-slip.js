const { getClientIp, checkRateLimit, corsHeaders, sbFetch, verifyJWT, logSecurityEvent } = require("./_security");

exports.handler = async (event) => {
  const headers = corsHeaders(event);
  if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers };
  if (event.httpMethod !== "POST") return { statusCode: 405, headers, body: JSON.stringify({ error: "Method Not Allowed" }) };

  const ip = getClientIp(event);
  if (!checkRateLimit(`slip:${ip}`, 10, 60000)) {
    return { statusCode: 429, headers, body: JSON.stringify({ error: "ส่งคำขอบ่อยเกินไป กรุณารอ 1 นาที" }) };
  }

  try {
    const user = verifyJWT(event);
    const { qrPayload, imageBase64 } = JSON.parse(event.body || "{}");
    if (!qrPayload && !imageBase64) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: "กรุณาแนบสลิปหรือ QR Payload" }) };
    }
    if (!process.env.SLIPOK_API_URL || !process.env.SLIPOK_API_KEY) {
      return { statusCode: 503, headers, body: JSON.stringify({ error: "ยังไม่ได้ตั้งค่า SLIPOK_API_URL / SLIPOK_API_KEY ใน Netlify" }) };
    }

    const res = await fetch(process.env.SLIPOK_API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-authorization": process.env.SLIPOK_API_KEY },
      body: JSON.stringify({ data: qrPayload, files: imageBase64, log: true })
    });
    const result = await res.json();
    if (!result.success || !result.data) {
      await logSecurityEvent("WARN", "SLIP_INVALID", ip, `User ${user.id} submitted invalid slip`);
      return { statusCode: 400, headers, body: JSON.stringify({ error: result.message || "สลิปไม่ถูกต้อง" }) };
    }

    const slip = result.data;
    const transRef = String(slip.transRef || "");
    const amount = Number(slip.amount || 0);
    if (!transRef || amount <= 0) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: "ไม่พบยอดเงินหรือเลขที่อ้างอิงในสลิป" }) };
    }

    const { data: dup } = await sbFetch(`used_slips?trans_ref=eq.${encodeURIComponent(transRef)}&limit=1`);
    if (dup && dup.length > 0) {
      await logSecurityEvent("HIGH", "SLIP_REPLAY_ATTEMPT", ip, `Duplicate slip ${transRef} by ${user.id}`);
      return { statusCode: 400, headers, body: JSON.stringify({ error: "สลิปนี้ถูกใช้งานไปแล้ว (ตรวจพบการส่งซ้ำ)" }) };
    }

    await sbFetch("used_slips", { method: "POST", body: { trans_ref: transRef, user_id: user.id, amount } });
    const { data: uRows } = await sbFetch(`users?id=eq.${encodeURIComponent(user.id)}&select=balance&limit=1`);
    const newBal = Number(uRows?.[0]?.balance || 0) + amount;
    await sbFetch(`users?id=eq.${encodeURIComponent(user.id)}`, { method: "PATCH", body: { balance: newBal } });
    await sbFetch("topups", { method: "POST", body: { topup_code: `TOP-${Date.now()}`, user_id: user.id, channel: "SLIP CHECK", amount, ref: transRef, status: "สำเร็จ" } });

    return { statusCode: 200, headers, body: JSON.stringify({ ok: true, amount, newBalance: newBal, transRef }) };
  } catch (err) {
    return { statusCode: 401, headers, body: JSON.stringify({ error: err.message }) };
  }
};
