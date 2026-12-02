const { getClientIp, checkRateLimit, corsHeaders, getSupabaseAdmin, verifyJWT, logSecurityEvent } = require("./_security");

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
    const supabase = getSupabaseAdmin();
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
      await logSecurityEvent(supabase, "WARN", "SLIP_INVALID", ip, `User ${user.id} submitted invalid slip`);
      return { statusCode: 400, headers, body: JSON.stringify({ error: result.message || "สลิปไม่ถูกต้อง" }) };
    }

    const slip = result.data;
    const transRef = String(slip.transRef || "");
    const amount = Number(slip.amount || 0);
    if (!transRef || amount <= 0) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: "ไม่พบยอดเงินหรือเลขที่อ้างอิงในสลิป" }) };
    }

    // Check anti-replay duplicate slip
    const { data: dup } = await supabase.from("used_slips").select("trans_ref").eq("trans_ref", transRef).maybeSingle();
    if (dup) {
      await logSecurityEvent(supabase, "HIGH", "SLIP_REPLAY_ATTEMPT", ip, `Duplicate slip ${transRef} by ${user.id}`);
      return { statusCode: 400, headers, body: JSON.stringify({ error: "สลิปนี้ถูกใช้งานไปแล้ว (ตรวจพบการส่งซ้ำ)" }) };
    }

    await supabase.from("used_slips").insert({ trans_ref: transRef, user_id: user.id, amount });
    const { data: uRow } = await supabase.from("users").select("balance").eq("id", user.id).single();
    const newBal = Number(uRow.balance) + amount;
    await supabase.from("users").update({ balance: newBal }).eq("id", user.id);
    await supabase.from("topups").insert({ topup_code: `TOP-${Date.now()}`, user_id: user.id, channel: "SLIP CHECK", amount, ref: transRef });

    return { statusCode: 200, headers, body: JSON.stringify({ ok: true, amount, newBalance: newBal, transRef }) };
  } catch (err) {
    return { statusCode: 401, headers, body: JSON.stringify({ error: err.message }) };
  }
};
