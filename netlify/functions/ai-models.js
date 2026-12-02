exports.handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: JSON.stringify({ error: "Method Not Allowed" }) };
  }
  try {
    const { provider, apiKey } = JSON.parse(event.body || "{}");
    let models = [];
    if (provider === "gemini") {
      const key = apiKey || process.env.GEMINI_API_KEY;
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`);
      const d = await r.json();
      models = (d.models || []).filter(m => (m.supportedGenerationMethods || []).includes("generateContent")).map(m => m.name.replace(/^models\//, ""));
    } else if (provider === "openai") {
      const key = apiKey || process.env.OPENAI_API_KEY;
      const r = await fetch("https://api.openai.com/v1/models", { headers: { Authorization: `Bearer ${key}` } });
      const d = await r.json();
      models = (d.data || []).map(m => m.id).filter(id => id.startsWith("gpt-") || id.startsWith("o1") || id.startsWith("o3") || id.startsWith("o4")).sort();
    } else if (provider === "groq") {
      const key = apiKey || process.env.GROQ_API_KEY;
      const r = await fetch("https://api.groq.com/openai/v1/models", { headers: { Authorization: `Bearer ${key}` } });
      const d = await r.json();
      models = (d.data || []).map(m => m.id).sort();
    } else if (provider === "anthropic") {
      models = ["claude-3-7-sonnet-20250219", "claude-3-5-sonnet-20241022", "claude-3-5-haiku-20241022"];
    }
    return { statusCode: 200, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ models }) };
  } catch (err) {
    return { statusCode: 500, body: JSON.stringify({ error: err.message }) };
  }
};
