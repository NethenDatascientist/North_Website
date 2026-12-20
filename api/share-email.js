export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  const endpoint =
    process.env.APPS_SCRIPT_SYNC_URL ||
    "PASTE_YOUR_WEB_APP_URL_HERE";

  if (!endpoint || endpoint.includes("https://script.google.com/macros/s/AKfycbydNVatPaHUOpDIHVD20smA9SOQY3HIFnUTCsHZKFliaXhGKmJkzhTtexslPhlrTUee/exec")) {
    return res.status(500).json({
      ok: false,
      error: "Apps Script URL is missing in api/share-email.js."
    });
  }

  try {
    const bodyText =
      typeof req.body === "string" ? req.body : JSON.stringify(req.body || {});

    const gasRes = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: bodyText,
      redirect: "follow"
    });

    const text = await gasRes.text();

    try {
      return res.status(200).json(JSON.parse(text));
    } catch {
      // Extract readable error from Google's HTML page if Apps Script failed
      const plain = text
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 180);

      return res.status(502).json({
        ok: false,
        error: `Apps Script replied with HTML (HTTP ${gasRes.status}): ${plain || "Check deployment access = Anyone and New version."}`
      });
    }
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: "Server proxy error: " + (err.message || err)
    });
  }
}
