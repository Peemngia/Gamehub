// 100% Free Auto-Approve Webhook for Android MacroDroid/Tasker Bank Notification Forwarding
const { corsHeaders, getSupabaseAdmin } = require("./_security");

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

    const supabase = getSupabaseAdmin();
    const { data: pending } = await supabase
      .from("topups")
      .select("*")
      .eq("status", "รอตรวจสอบ")
      .eq("amount", amt)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (!pending) return { statusCode: 200, headers, body: JSON.stringify({ matched: false }) };

    const { data: uRow } = await supabase.from("users").select("balance").eq("id", pending.user_id).single();
    await supabase.from("users").update({ balance: Number(uRow.balance) + amt }).eq("id", pending.user_id);
    await supabase.from("topups").update({ status: "สำเร็จ" }).eq("id", pending.id);

    return { statusCode: 200, headers, body: JSON.stringify({ matched: true, topupId: pending.id, amount: amt }) };
  } catch (err) {
    return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) };
  }
};
