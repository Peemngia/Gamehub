const { getClientIp, checkRateLimit, corsHeaders, sbFetch, verifyJWT, logSecurityEvent } = require("./_security");

exports.handler = async (event) => {
  const headers = corsHeaders(event);
  if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers };
  if (event.httpMethod !== "POST") return { statusCode: 405, headers, body: JSON.stringify({ error: "Method Not Allowed" }) };

  const ip = getClientIp(event);
  if (!checkRateLimit(`tm:${ip}`, 10, 60000)) {
    return { statusCode: 429, headers, body: JSON.stringify({ error: "ส่งคำขอบ่อยเกินไป กรุณารอ 1 นาที" }) };
  }

  try {
    const user = verifyJWT(event);
    const { voucherUrl } = JSON.parse(event.body || "{}");
    const match = String(voucherUrl || "").match(/v=([a-zA-Z0-9]{18,40})/);
    if (!match) return { statusCode: 400, headers, body: JSON.stringify({ error: "รูปแบบลิงก์ซองอั่งเปาไม่ถูกต้อง" }) };
    const voucherHash = match[1];

    const { data: dup } = await sbFetch(`used_vouchers?voucher_hash=eq.${encodeURIComponent(voucherHash)}&limit=1`);
    if (dup && dup.length > 0) {
      await logSecurityEvent("HIGH", "VOUCHER_REPLAY", ip, `Duplicate voucher ${voucherHash} by ${user.id}`);
      return { statusCode: 400, headers, body: JSON.stringify({ error: "ซองอั่งเปานี้ถูกใช้งานไปแล้ว" }) };
    }

    if (!process.env.TRUEMONEY_API_URL || !process.env.TRUEMONEY_PHONE) {
      return { statusCode: 503, headers, body: JSON.stringify({ error: "ยังไม่ได้ตั้งค่า TRUEMONEY_API_URL / TRUEMONEY_PHONE ใน Netlify" }) };
    }

    const r = await fetch(process.env.TRUEMONEY_API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.TRUEMONEY_API_KEY || ""}` },
      body: JSON.stringify({ voucher: voucherHash, phone: process.env.TRUEMONEY_PHONE })
    });
    const data = await r.json();
    const amount = Number(data.amount || 0);
    if (!data.success || amount <= 0) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: data.message || "ไม่สามารถรับเงินจากซองนี้ได้" }) };
    }

    await sbFetch("used_vouchers", { method: "POST", body: { voucher_hash: voucherHash, user_id: user.id, amount } });
    const { data: uRows } = await sbFetch(`users?id=eq.${encodeURIComponent(user.id)}&select=balance&limit=1`);
    const newBal = Number(uRows?.[0]?.balance || 0) + amount;
    await sbFetch(`users?id=eq.${encodeURIComponent(user.id)}`, { method: "PATCH", body: { balance: newBal } });
    await sbFetch("topups", { method: "POST", body: { topup_code: `TOP-${Date.now()}`, user_id: user.id, channel: "TrueMoney อั่งเปา", amount, ref: voucherHash, status: "สำเร็จ" } });

    return { statusCode: 200, headers, body: JSON.stringify({ ok: true, amount, newBalance: newBal }) };
  } catch (err) {
    return { statusCode: 401, headers, body: JSON.stringify({ error: err.message }) };
  }
};
