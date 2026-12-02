const { getClientIp, checkRateLimit, corsHeaders, fbFetch, verifyJWT } = require("./_security");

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
    const { productId, qty = 1, couponCode } = JSON.parse(event.body || "{}");
    const count = Math.max(1, Math.min(50, parseInt(qty, 10) || 1));

    const [store, uRow] = await Promise.all([
      fbFetch("store_state"),
      fbFetch(`users/${encodeURIComponent(user.username)}`)
    ]);
    if (!store) return { statusCode: 404, headers, body: JSON.stringify({ error: "ยังไม่มีข้อมูลร้านค้า (แอดมินกรุณาเข้าสู่ระบบ 1 ครั้ง)" }) };

    const product = (store.products || []).find(p => p.id === productId);
    if (!product) return { statusCode: 404, headers, body: JSON.stringify({ error: "ไม่พบสินค้า" }) };
    if (!Array.isArray(product.stock) || product.stock.length < count) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: "สต็อกสินค้าไม่เพียงพอ" }) };
    }

    let subtotal = Number(product.price) * count;
    let discount = 0;
    if (couponCode) {
      const cp = (store.coupons || []).find(c => c.code.toUpperCase() === couponCode.trim().toUpperCase() && c.active && c.type !== "redeem_topup" && c.used < c.maxUses);
      if (cp) {
        discount = cp.type === "discount_percent" ? Math.round(subtotal * (Number(cp.value) / 100)) : Math.min(subtotal, Number(cp.value));
        cp.used += 1;
      }
    }
    const afterDiscount = Math.max(0, subtotal - discount);
    const fee = store.settings?.feeEnabled ? Math.round(afterDiscount * ((store.settings?.feePercent || 0) / 100)) : 0;
    const total = afterDiscount + fee;

    if (!uRow || uRow.banned) return { statusCode: 403, headers, body: JSON.stringify({ error: "บัญชีถูกระงับ" }) };
    if (Number(uRow.balance) < total) return { statusCode: 400, headers, body: JSON.stringify({ error: "ยอดเงินคงเหลือไม่เพียงพอ" }) };

    const newBalance = Number(uRow.balance) - total;
    const items = product.stock.splice(0, count);
    store.soldCount = (store.soldCount || 0) + count;
    const orderCode = "ORD-" + Date.now().toString().slice(-6);
    const orderObj = {
      id: orderCode, userId: user.id, username: uRow.username, productId: product.id, productName: product.name,
      qty: count, total, items, dateISO: new Date().toISOString().slice(0, 10), createdAt: new Date().toLocaleString("th-TH")
    };
    if (!Array.isArray(store.orders)) store.orders = [];
    store.orders.unshift(orderObj);

    await fbFetch(`users/${encodeURIComponent(user.username)}`, "PATCH", { balance: newBalance });
    await fbFetch("store_state", "PUT", store);

    return { statusCode: 200, headers, body: JSON.stringify({ ok: true, orderCode, total, items, newBalance, order: orderObj }) };
  } catch (err) {
    return { statusCode: 401, headers, body: JSON.stringify({ error: err.message }) };
  }
};
