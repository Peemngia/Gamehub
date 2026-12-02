const { corsHeaders, fbFetch, verifyJWT } = require("./_security");

exports.handler = async (event) => {
  const headers = corsHeaders(event);
  if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers };

  try {
    if (event.httpMethod === "GET") {
      const [allUsers, store] = await Promise.all([
        fbFetch("users"),
        fbFetch("store_state")
      ]);
      const usersCount = allUsers ? Object.keys(allUsers).length : 0;
      let publicStore = null;
      if (store) {
        const publicProducts = (store.products || []).map(p => ({
          ...p,
          stockCount: Array.isArray(p.stock) ? p.stock.length : (p.stockCount || 0),
          stock: new Array(Array.isArray(p.stock) ? p.stock.length : (p.stockCount || 0)).fill("LOCKED")
        }));
        publicStore = {
          settings: { ...store.settings, ai: undefined, webhook: undefined },
          categories: store.categories || [],
          products: publicProducts,
          carousels: store.carousels || [],
          shortcuts: store.shortcuts || [],
          reviews: store.reviews || [],
          gachaRewards: store.gachaRewards || [],
          soldCount: store.soldCount || 0
        };
      }
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ online: true, usersCount, hasAdmin: usersCount > 0, store: publicStore })
      };
    }

    if (event.httpMethod === "POST") {
      const user = verifyJWT(event);
      const body = JSON.parse(event.body || "{}");

      if (body.action === "me") {
        const [u, store] = await Promise.all([
          fbFetch(`users/${encodeURIComponent(user.username)}`),
          fbFetch("store_state")
        ]);
        const myOrders = ((store && store.orders) || []).filter(o => o.userId === user.id || o.username === user.username);
        const myTopups = ((store && store.topups) || []).filter(t => t.userId === user.id || t.username === user.username);
        return {
          statusCode: 200,
          headers,
          body: JSON.stringify({
            user: u ? { id: u.id, username: u.username, email: u.email, role: u.role, balance: Number(u.balance || 0), banned: u.banned } : null,
            myOrders,
            myTopups
          })
        };
      }

      if (body.action === "redeem") {
        const code = String(body.code || "").trim().toUpperCase();
        const [store, u] = await Promise.all([
          fbFetch("store_state"),
          fbFetch(`users/${encodeURIComponent(user.username)}`)
        ]);
        const cp = store && (store.coupons || []).find(c => c.code.toUpperCase() === code && c.type === "redeem_topup" && c.active && c.used < c.maxUses);
        if (!cp) return { statusCode: 400, headers, body: JSON.stringify({ error: "กิ๊ฟโค้ดไม่ถูกต้องหรือถูกใช้ครบแล้ว" }) };
        cp.used += 1;
        const amt = Number(cp.value || 0);
        const newBal = Number(u?.balance || 0) + amt;
        const topupObj = { id: "TOP-" + Date.now().toString().slice(-6), userId: user.id, username: user.username, channel: `กิ๊ฟโค้ด (${cp.code})`, amount: amt, ref: cp.code, status: "สำเร็จ", dateISO: new Date().toISOString().slice(0, 10), createdAt: new Date().toLocaleString("th-TH") };
        if (!Array.isArray(store.topups)) store.topups = [];
        store.topups.unshift(topupObj);
        await fbFetch(`users/${encodeURIComponent(user.username)}`, "PATCH", { balance: newBal });
        await fbFetch("store_state", "PUT", store);
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true, amount: amt, newBalance: newBal, topup: topupObj }) };
      }

      if (user.role !== "admin") return { statusCode: 403, headers, body: JSON.stringify({ error: "Admin only" }) };

      if (body.action === "save_store") {
        await fbFetch("store_state", "PUT", body.store);
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true }) };
      }

      if (body.action === "get_admin_store") {
        const [store, allUsers] = await Promise.all([fbFetch("store_state"), fbFetch("users")]);
        const usersList = Object.values(allUsers || {}).map(u => ({ id: u.id, username: u.username, email: u.email, role: u.role, balance: Number(u.balance || 0), banned: u.banned, created_at: u.created_at }));
        return { statusCode: 200, headers, body: JSON.stringify({ store, users: usersList }) };
      }

      if (body.action === "update_user") {
        const uname = String(body.targetId || "").replace(/^u_/, "");
        await fbFetch(`users/${encodeURIComponent(uname)}`, "PATCH", body.updates);
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true }) };
      }
    }

    return { statusCode: 400, headers, body: JSON.stringify({ error: "Bad Request" }) };
  } catch (err) {
    return { statusCode: 200, headers, body: JSON.stringify({ online: false, error: err.message }) };
  }
};
