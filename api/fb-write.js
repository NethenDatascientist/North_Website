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
  const host = String(req.headers.host || "").toLowerCase();
  const check = (raw) => {
    try {
      const u = new URL(raw);
      return (
        u.host.toLowerCase() === host ||
        u.hostname === "localhost" ||
        u.hostname === "127.0.0.1" ||
        u.hostname.endsWith(".vercel.app")
      );
    } catch (_) {
      return false;
    }
  };
  const origin = String(req.headers.origin || "").trim();
  if (origin && check(origin)) return true;
  const referer = String(req.headers.referer || "").trim();
  if (referer && check(referer)) return true;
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

  return "";
}

function validateVisitPayload(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return "Invalid visit log payload";
  }
  const size = Buffer.byteLength(JSON.stringify(data), "utf8");
  if (size > 32768) return "Visit log payload too large";
  return null;
}

function checkAdminPass(req) {
  const expected = process.env.ADMIN_PASSWORD || "north";
  const provided = req.headers["x-admin-pass"] || "";
  return safeEqual(provided, expected) ? null : "Incorrect admin password";
}

function validateWriteRequest(req, path, method, data) {
  if (!path || typeof path !== "string") return "Missing path";
  if (path.includes("..") || path.startsWith("/") || path.includes("?") || path.includes("#")) {
    return "Invalid path";
  }
  const m = String(method || "").toUpperCase();
  if (!["PUT", "POST", "PATCH", "DELETE"].includes(m)) return "Unsupported method";

  // Visitor Logs (Public POST/PATCH capped at 32KB; Admin-only DELETE)
  if (path === "mi_visit_logs") {
    if (m === "POST") return validateVisitPayload(data);
    if (m === "DELETE") return checkAdminPass(req);
    return "Method not allowed on visit logs root";
  }
  if (/^mi_visit_logs\/[A-Za-z0-9_\-]+$/.test(path)) {
    if (m === "PATCH") return validateVisitPayload(data);
    if (m === "DELETE") return checkAdminPass(req);
    return "Method not allowed on single visit log";
  }

  return "Path not allowed";
}

function getClientIp(req) {
  const xff = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  const realIp = String(req.headers["x-real-ip"] || "").trim();
  return xff || realIp || req.socket?.remoteAddress || "Unknown";
}

function classifyNetworkLabel(ispName, clientNetType) {
  const isp = String(ispName || "").trim();
  const net = String(clientNetType || "").toLowerCase();
  let prefix = "Broadband / Office Wi-Fi";
  if (net === "cellular") {
    prefix = "Mobile Data (Cellular)";
  } else if (net === "wifi") {
    prefix = "Broadband / Office Wi-Fi";
  } else if (net === "ethernet") {
    prefix = "Office LAN / Ethernet";
  }
  return isp ? `${prefix} — ${isp}` : "";
}

async function enrichServerGeo(req, payload) {
  const ip = getClientIp(req);
  const vCity = decodeURIComponent(String(req.headers["x-vercel-ip-city"] || "").trim());
  const vRegion = decodeURIComponent(String(req.headers["x-vercel-ip-country-region"] || "").trim());
  const vCountry = String(req.headers["x-vercel-ip-country"] || "").trim();

  let city = vCity;
  let region = vRegion;
  let country = vCountry === "IN" ? "India" : vCountry;
  let isp = "";

  // Enrich full region/country name + ISP via ipwho.is (fast timeout, non-fatal)
  if (ip && ip !== "Unknown" && !/^(127\.|10\.|192\.168\.|::1)/.test(ip)) {
    try {
      const geoRes = await fetch(`https://ipwho.is/${encodeURIComponent(ip)}`, {
        signal: AbortSignal.timeout(2200)
      });
      if (geoRes.ok) {
        const g = await geoRes.json();
        if (g && g.success !== false) {
          if (g.city) city = g.city;
          if (g.region) region = g.region;
          if (g.country) country = g.country;
          isp = (g.connection && (g.connection.isp || g.connection.org)) || "";
        }
      }
    } catch (_) {}
  }

  const location = [city, region, country].filter(Boolean).join(", ");
  const networkLabel = classifyNetworkLabel(isp, payload.netType);

  return {
    ...payload,
    ip: ip || "Unknown",
    location: location || "-",
    isp: isp || "-",
    network: networkLabel || (isp || "-"),
    ua: payload.ua || String(req.headers["user-agent"] || "").slice(0, 260)
  };
}

module.exports = async function handler(req, res) {
  const origin = String(req.headers.origin || "").replace(/\/+$/, "");
  if (origin && isOriginAllowed(req)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-admin-pass");

  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!isOriginAllowed(req)) {
    return res.status(403).json({ error: "Forbidden origin" });
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {});
    const { path, method } = body;
    let { data } = body;

    const validationErr = validateWriteRequest(req, path, method, data);
    if (validationErr) {
      return res.status(403).json({ error: validationErr });
    }

    const upperMethod = String(method).toUpperCase();
    if (path === "mi_visit_logs" && upperMethod === "POST") {
      data = await enrichServerGeo(req, data);
    }

    const authQuery = await getFirebaseAuthQuery();
    const fbUrl = authQuery
      ? `${FIREBASE_DB_URL}/${path}.json?${authQuery}`
      : `${FIREBASE_DB_URL}/${path}.json`;

    const fbOpts = {
      signal: AbortSignal.timeout(15000),
      method: upperMethod,
      headers: { "Content-Type": "application/json" }
    };
    if (upperMethod !== "DELETE") {
      fbOpts.body = JSON.stringify(data);
    }

    const fbResp = await fetch(fbUrl, fbOpts);
    const respText = await fbResp.text();

    if (!fbResp.ok) {
      return res.status(fbResp.status).json({
        error: "Firebase write failed",
        detail: respText.slice(0, 200)
      });
    }

    res.setHeader("Content-Type", "application/json");
    return res.status(200).send(respText || "null");
  } catch (err) {
    console.error("fb-write error:", err);
    return res.status(500).json({ error: err?.message || "Internal server error" });
  }
};
