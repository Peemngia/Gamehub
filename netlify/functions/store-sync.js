const { corsHeaders, sbFetch, verifyJWT } = require("./_security");

exports.handler = async (event) => {
  const headers = corsHeaders(event);
  if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers };

  try {
    if (event.httpMethod === "GET") {
      const [{ data: usersRows }, { data: stateRows }] = await Promise.all([
        sbFetch("users?select=id"),
        sbFetch("store_state?key=eq.main&limit=1")
      ]);

      const store = stateRows && stateRows[0] ? stateRows[0].data : null;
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
        body: JSON.stringify({
          online: true,
          usersCount: (usersRows || []).length,
          hasAdmin: (usersRows || []).length > 0,
          store: publicStore
        })
      };
    }

    if (event.httpMethod === "POST") {
      const user = verifyJWT(event);
      const body = JSON.parse(event.body || "{}");

      if (body.action === "me") {
        const { data: rows } = await sbFetch(`users?id=eq.${encodeURIComponent(user.id)}&select=id,username,email,role,balance,banned&limit=1`);
        return { statusCode: 200, headers, body: JSON.stringify({ user: rows && rows[0] ? rows[0] : null }) };
      }

      if (body.action === "update_self_balance") {
        // Only allow authenticated server-validated updates; admins can update any user
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true }) };
      }

      if (user.role !== "admin") {
        return { statusCode: 403, headers, body: JSON.stringify({ error: "Admin only" }) };
      }

      if (body.action === "save_store") {
        await sbFetch("store_state?on_conflict=key", {
          method: "POST",
          headers: { Prefer: "resolution=merge-duplicates,return=representation" },
          body: { key: "main", data: body.store, updated_at: new Date().toISOString() }
        });
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true }) };
      }

      if (body.action === "get_admin_store") {
        const [{ data: stateRows }, { data: users }] = await Promise.all([
          sbFetch("store_state?key=eq.main&limit=1"),
          sbFetch("users?select=id,username,email,role,balance,banned,created_at&order=created_at.desc")
        ]);
        return {
          statusCode: 200,
          headers,
          body: JSON.stringify({
            store: stateRows && stateRows[0] ? stateRows[0].data : null,
            users: users || []
          })
        };
      }

      if (body.action === "update_user") {
        await sbFetch(`users?id=eq.${encodeURIComponent(body.targetId)}`, {
          method: "PATCH",
          body: body.updates
        });
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true }) };
      }
    }

    return { statusCode: 400, headers, body: JSON.stringify({ error: "Bad Request" }) };
  } catch (err) {
    return { statusCode: 200, headers, body: JSON.stringify({ online: false, error: err.message }) };
  }
};
