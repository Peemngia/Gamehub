const { corsHeaders, getSupabaseAdmin, verifyJWT } = require("./_security");

exports.handler = async (event) => {
  const headers = corsHeaders(event);
  if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers };

  try {
    const supabase = getSupabaseAdmin();

    if (event.httpMethod === "GET") {
      const [{ count: usersCount }, { data: stateRow }] = await Promise.all([
        supabase.from("users").select("*", { count: "exact", head: true }),
        supabase.from("store_state").select("data").eq("key", "main").maybeSingle()
      ]);

      const store = stateRow?.data || null;
      // Strip secret stock lines from public payload so nobody can inspect passwords in DevTools!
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
          usersCount: usersCount || 0,
          hasAdmin: (usersCount || 0) > 0,
          store: publicStore
        })
      };
    }

    if (event.httpMethod === "POST") {
      const user = verifyJWT(event);
      const body = JSON.parse(event.body || "{}");

      if (body.action === "me") {
        const { data: u } = await supabase.from("users").select("id, username, email, role, balance, banned").eq("id", user.id).single();
        return { statusCode: 200, headers, body: JSON.stringify({ user: u }) };
      }

      if (user.role !== "admin") {
        return { statusCode: 403, headers, body: JSON.stringify({ error: "Admin only" }) };
      }

      if (body.action === "save_store") {
        await supabase.from("store_state").upsert({ key: "main", data: body.store, updated_at: new Date().toISOString() });
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true }) };
      }

      if (body.action === "get_admin_store") {
        const [{ data: stateRow }, { data: users }, { data: orders }, { data: topups }] = await Promise.all([
          supabase.from("store_state").select("data").eq("key", "main").maybeSingle(),
          supabase.from("users").select("id, username, email, role, balance, banned, created_at").order("created_at", { ascending: false }),
          supabase.from("orders").select("*").order("created_at", { ascending: false }).limit(100),
          supabase.from("topups").select("*").order("created_at", { ascending: false }).limit(100)
        ]);
        return { statusCode: 200, headers, body: JSON.stringify({ store: stateRow?.data || null, users: users || [], orders: orders || [], topups: topups || [] }) };
      }

      if (body.action === "update_user") {
        await supabase.from("users").update(body.updates).eq("id", body.targetId);
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true }) };
      }
    }

    return { statusCode: 400, headers, body: JSON.stringify({ error: "Bad Request" }) };
  } catch (err) {
    return { statusCode: 200, headers, body: JSON.stringify({ online: false, error: err.message }) };
  }
};
