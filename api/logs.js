const crypto = require("crypto");

const FIREBASE_DB_URL = (
  process.env.FIREBASE_DB_URL ||
  "https://mi-north-zone-abstract-default-rtdb.asia-southeast1.firebasedatabase.app"
).replace(/\/+$/, "");

let cachedToken = { value: "", expiresAt: 0 };

function safeEqual(a, b) {
  const s1 = Buffer.from(String(a || ""), "utf8");
  const s2 = Buffer.from(String(b || ""), "utf8");
  if (!s1.length || s1.length !== s2.length) return false;
  return crypto.timingSafeEqual(s1, s2);
}

function isOriginAllowed(req) {
  const origin = String(req.headers.origin || "").trim().replace(/\/+$/, "");
  if (!origin) return true;
  const host = String(req.headers.host || "").toLowerCase();
  try {
    const u = new URL(origin);
    if (u.host.toLowerCase() === host) return true;
    if (u.hostname === "localhost" || u.hostname === "127.0.0.1") return true;
    if (u.hostname.endsWith(".vercel.app")) return true;
  } catch (_) {}
  return false;
}

async function getFirebaseAuthQuery() {
  const saRaw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (saRaw) {
    const now = Math.floor(Date.now() / 1000);
    if (cachedToken.value && cachedToken.expiresAt > now + 120) {
      return `access_token=${encodeURIComponent(cachedToken.value)}`;
    }
    const sa = JSON.parse(saRaw);
    const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
    const claim = Buffer.from(JSON.stringify({
      iss: sa.client_email,
      scope: "https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/firebase.database",
      aud: sa.token_uri || "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600
    })).toString("base64url");
    const signer = crypto.createSign("RSA-SHA256");
    signer.update(`${header}.${claim}`);
    const sig = signer.sign(sa.private_key, "base64url");

    const tokenResp = await fetch(sa.token_uri || "https://oauth2.googleapis.com/token", {
      signal: AbortSignal.timeout(5000),
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${encodeURIComponent(`${header}.${claim}.${sig}`)}`
    });
    if (!tokenResp.ok) {
      const errTxt = await tokenResp.text().catch(() => "");
      throw new Error(`OAuth token error (${tokenResp.status}): ${errTxt.slice(0, 160)}`);
    }
    const tokenJson = await tokenResp.json();
    cachedToken = {
      value: tokenJson.access_token,
      expiresAt: now + (Number(tokenJson.expires_in) || 3600)
    };
    return `access_token=${encodeURIComponent(cachedToken.value)}`;
  }

  const dbSecret = process.env.FIREBASE_DB_SECRET;
  if (dbSecret) {
    return `auth=${encodeURIComponent(dbSecret.trim())}`;
  }

  // Fallback when North Zone Firebase RTDB does not require auth yet
  return "";
}

module.exports = async function handler(req, res) {
  const origin = String(req.headers.origin || "").replace(/\/+$/, "");
  if (origin && isOriginAllowed(req)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-admin-pass");
  res.setHeader("Cache-Control", "no-store, max-age=0");

  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET" && req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  // Uses Vercel ADMIN_PASSWORD if set, otherwise falls back to North Zone's existing admin password ("north")
  const expected = process.env.ADMIN_PASSWORD || "north";
  const provided = req.headers["x-admin-pass"] || "";
  if (!safeEqual(provided, expected)) {
    return res.status(401).json({ error: "Incorrect admin password" });
  }

  try {
    const authQuery = await getFirebaseAuthQuery();
    const fbUrl = authQuery
      ? `${FIREBASE_DB_URL}/mi_visit_logs.json?${authQuery}`
      : `${FIREBASE_DB_URL}/mi_visit_logs.json`;

    const fbResp = await fetch(fbUrl, { signal: AbortSignal.timeout(8000) });
    const respText = await fbResp.text();
    if (!fbResp.ok) {
      return res.status(fbResp.status).json({ error: "Failed to read logs from Firebase" });
    }
    res.setHeader("Content-Type", "application/json");
    return res.status(200).send(respText || "{}");
  } catch (err) {
    console.error("logs api error:", err);
    return res.status(500).json({ error: err?.message || "Internal server error" });
  }
};
