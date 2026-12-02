const { getClientIp, checkRateLimit, corsHeaders, fbFetch, verifyJWT, logSecurityEvent } = require("./_security");

exports.handler = async (event) => {
  const headers = corsHeaders(event);
  if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers };
  if (event.httpMethod !== "POST") return { statusCode: 405, headers, body: JSON.stringify({ error: "Method Not Allowed" }) };

  const ip = getClientIp(event);
  if (!checkRateLimit(`tm:${ip}`, 10, 60000)) return { statusCode: 429, headers, body: JSON.stringify({ error: "ส่งคำขอบ่อยเกินไป" }) };

  try {
    const user = verifyJWT(event);
    const { voucherUrl } = JSON.parse(event.body || "{}");
    const match = String(voucherUrl || "").match(/v=([a-zA-Z0-9]{18,40})/);
    if (!match) return { statusCode: 400, headers, body: JSON.stringify({ error: "รูปแบบลิงก์ซองอั่งเปาไม่ถูกต้อง" }) };
    const voucherHash = match[1];

    const dup = await fbFetch(`used_vouchers/${encodeURIComponent(voucherHash)}`);
    if (dup) {
      await logSecurityEvent("HIGH", "VOUCHER_REPLAY", ip, `Duplicate voucher ${voucherHash}`);
      return { statusCode: 400, headers, body: JSON.stringify({ error: "ซองอั่งเปานี้ถูกใช้งานไปแล้ว" }) };
    }

    if (!process.env.TRUEMONEY_API_URL || !process.env.TRUEMONEY_PHONE) {
      return { statusCode: 503, headers, body: JSON.stringify({ error: "ยังไม่ได้ตั้งค่า TRUEMONEY_API_URL / TRUEMONEY_PHONE" }) };
    }

    const r = await fetch(process.env.TRUEMONEY_API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.TRUEMONEY_API_KEY || ""}` },
      body: JSON.stringify({ voucher: voucherHash, phone: process.env.TRUEMONEY_PHONE })
    });
    const data = await r.json();
    const amount = Number(data.amount || 0);
    if (!data.success || amount <= 0) return { statusCode: 400, headers, body: JSON.stringify({ error: data.message || "ไม่สามารถรับเงินจากซองนี้ได้" }) };

    await fbFetch(`used_vouchers/${encodeURIComponent(voucherHash)}`, "PUT", { user: user.username, amount, at: new Date().toISOString() });
    const uRow = await fbFetch(`users/${encodeURIComponent(user.username)}`);
    const newBal = Number(uRow?.balance || 0) + amount;
    await fbFetch(`users/${encodeURIComponent(user.username)}`, "PATCH", { balance: newBal });
    return { statusCode: 200, headers, body: JSON.stringify({ ok: true, amount, newBalance: newBal }) };
  } catch (err) {
    return { statusCode: 401, headers, body: JSON.stringify({ error: err.message }) };
  }
};
