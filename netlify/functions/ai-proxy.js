// Netlify Serverless Function: Multi-AI Proxy (Gemini, OpenAI, Claude, Groq)
exports.handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: JSON.stringify({ error: "Method Not Allowed" }) };
  }

  try {
    const { model = "gemini-2.5-flash", apiKey: clientKey, prompt, storeContext } = JSON.parse(event.body || "{}");
    const sysPrompt = `คุณคือผู้ช่วย AI จัดการร้านขายรหัสเกมชื่อ ${storeContext?.storeName || "GAMEHUB"} ปัจจุบันมีสินค้า ${storeContext?.productsCount || 0} รายการ สต็อก ${storeContext?.totalStock || 0} ชิ้น ออเดอร์ ${storeContext?.ordersCount || 0} รายการ จงตอบสั้น กระชับ เป็นภาษาไทย`;

    let reply = null;

    if (model.startsWith("gemini")) {
      const key = clientKey || process.env.GEMINI_API_KEY;
      if (!key) return { statusCode: 200, body: JSON.stringify({ reply: null, note: "no_key" }) };
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: `${sysPrompt}\n\nคำสั่ง: ${prompt}` }] }] })
      });
      const data = await r.json();
      reply = data?.candidates?.[0]?.content?.parts?.[0]?.text || null;
    } else if (model.startsWith("gpt")) {
      const key = clientKey || process.env.OPENAI_API_KEY;
      if (!key) return { statusCode: 200, body: JSON.stringify({ reply: null, note: "no_key" }) };
      const r = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify({ model, messages: [{ role: "system", content: sysPrompt }, { role: "user", content: prompt }] })
      });
      const data = await r.json();
      reply = data?.choices?.[0]?.message?.content || null;
    } else if (model.startsWith("claude")) {
      const key = clientKey || process.env.ANTHROPIC_API_KEY;
      if (!key) return { statusCode: 200, body: JSON.stringify({ reply: null, note: "no_key" }) };
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model: "claude-3-7-sonnet-20250219", max_tokens: 512, system: sysPrompt, messages: [{ role: "user", content: prompt }] })
      });
      const data = await r.json();
      reply = data?.content?.[0]?.text || null;
    } else if (model.startsWith("llama")) {
      const key = clientKey || process.env.GROQ_API_KEY;
      if (!key) return { statusCode: 200, body: JSON.stringify({ reply: null, note: "no_key" }) };
      const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify({ model: "llama-3.3-70b-versatile", messages: [{ role: "system", content: sysPrompt }, { role: "user", content: prompt }] })
      });
      const data = await r.json();
      reply = data?.choices?.[0]?.message?.content || null;
    }

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reply })
    };
  } catch (err) {
    return { statusCode: 200, body: JSON.stringify({ reply: null, error: err.message }) };
  }
};
