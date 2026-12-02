const { corsHeaders, sbFetch } = require("./_security");

exports.handler = async (event) => {
  const headers = corsHeaders(event);
  if (event.httpMethod !== "POST") return { statusCode: 405, headers, body: JSON.stringify({ error: "Method Not Allowed" }) };
  try {
    const { secret, amount } = JSON.parse(event.body || "{}");
    if (!process.env.NOTIFY_WEBHOOK_SECRET || secret !== process.env.NOTIFY_WEBHOOK_SECRET) {
      return { statusCode: 403, headers, body: JSON.stringify({ error: "Forbidden" }) };
    }
    const amt = Number(amount);
    if (!amt || amt <= 0) return { statusCode: 400, headers, body: JSON.stringify({ error: "Invalid amount" }) };

    const { data: pendingRows } = await sbFetch(`topups?status=eq.${encodeURIComponent("รอตรวจสอบ")}&amount=eq.${amt}&order=created_at.asc&limit=1`);
    const pending = pendingRows?.[0];
    if (!pending) return { statusCode: 200, headers, body: JSON.stringify({ matched: false }) };

    const { data: uRows } = await sbFetch(`users?id=eq.${encodeURIComponent(pending.user_id)}&select=balance&limit=1`);
    const newBal = Number(uRows?.[0]?.balance || 0) + amt;
    await sbFetch(`users?id=eq.${encodeURIComponent(pending.user_id)}`, { method: "PATCH", body: { balance: newBal } });
    await sbFetch(`topups?id=eq.${pending.id}`, { method: "PATCH", body: { status: "สำเร็จ" } });

    return { statusCode: 200, headers, body: JSON.stringify({ matched: true, topupId: pending.id, amount: amt }) };
  } catch (err) {
    return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) };
  }
};
