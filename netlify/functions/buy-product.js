const { getClientIp, checkRateLimit, corsHeaders, getSupabaseAdmin, verifyJWT } = require("./_security");

exports.handler = async (event) => {
  const headers = corsHeaders(event);
  if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers };
  if (event.httpMethod !== "POST") return { statusCode: 405, headers, body: JSON.stringify({ error: "Method Not Allowed" }) };

  const ip = getClientIp(event);
  if (!checkRateLimit(`buy:${ip}`, 20, 60000)) {
    return { statusCode: 429, headers, body: JSON.stringify({ error: "ทำรายการเร็วเกินไป กรุณารอสักครู่" }) };
  }

  try {
    const user = verifyJWT(event);
    const supabase = getSupabaseAdmin();
    const { productId, qty = 1, couponCode } = JSON.parse(event.body || "{}");
    const count = Math.max(1, Math.min(50, parseInt(qty, 10) || 1));

    const { data: product } = await supabase.from("products").select("*").eq("id", productId).single();
    if (!product) return { statusCode: 404, headers, body: JSON.stringify({ error: "ไม่พบสินค้า" }) };

    let subtotal = Number(product.price) * count;
    let discount = 0;
    if (couponCode) {
      const { data: cp } = await supabase.from("coupons").select("*").ilike("code", couponCode.trim()).eq("active", true).maybeSingle();
      if (cp && cp.used < cp.max_uses && cp.type !== "redeem_topup") {
        discount = cp.type === "discount_percent" ? Math.round(subtotal * (Number(cp.value) / 100)) : Math.min(subtotal, Number(cp.value));
        await supabase.from("coupons").update({ used: cp.used + 1 }).eq("id", cp.id);
      }
    }
    const total = Math.max(0, subtotal - discount);

    const { data: rpcRes, error: rpcErr } = await supabase.rpc("purchase_product_atomic", {
      p_user_id: user.id,
      p_product_id: productId,
      p_qty: count,
      p_total: total
    });
    if (rpcErr) return { statusCode: 400, headers, body: JSON.stringify({ error: rpcErr.message }) };

    return { statusCode: 200, headers, body: JSON.stringify(rpcRes) };
  } catch (err) {
    return { statusCode: 401, headers, body: JSON.stringify({ error: err.message }) };
  }
};
