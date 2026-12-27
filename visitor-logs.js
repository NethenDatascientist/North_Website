/* =====================================================================
   North Zone — Silent Visitor Telemetry & ?logs=1 Admin Logs Viewer
   Mirrors the WD (ae-aee-overdue) mi_visit_logs architecture.
   ===================================================================== */
(function initNorthVisitorLogs() {
  "use strict";

  const params = new URLSearchParams(window.location.search);
  const IS_LOGS_MODE = params.get("logs") === "1";

  // ================= SHARED HELPERS =================
  function escHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatIstDateTime(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return d.toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: true
    });
  }

  function formatDuration(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    const rem = s % 60;
    if (m < 60) return `${m}m ${rem}s`;
    const h = Math.floor(m / 60);
    const rm = m % 60;
    return `${h}h ${rm}m`;
  }

  function parseUserAgent(ua) {
    const s = String(ua || "");
    let device = "Desktop";
    if (/iPad|Tablet|PlayBook|Silk/i.test(s) || (/Android/i.test(s) && !/Mobile/i.test(s))) {
      device = "Tablet";
    } else if (/Mobile|Android.*Mobile|iPhone|iPod|BlackBerry|IEMobile|Opera Mini/i.test(s)) {
      device = "Mobile";
    }

    let os = "Unknown OS";
    if (/Windows NT 10\.0/i.test(s)) os = "Windows 10/11";
    else if (/Windows NT/i.test(s)) os = "Windows";
    else if (/iPhone|iPad|iPod/i.test(s)) os = "iOS";
    else if (/Android/i.test(s)) os = "Android";
    else if (/Mac OS X/i.test(s)) os = "macOS";
    else if (/CrOS/i.test(s)) os = "ChromeOS";
    else if (/Linux/i.test(s)) os = "Linux";

    let browser = "Unknown";
    if (/Edg\//i.test(s)) browser = "Edge";
    else if (/OPR\/|Opera/i.test(s)) browser = "Opera";
    else if (/Firefox\//i.test(s)) browser = "Firefox";
    else if (/Chrome\//i.test(s) && !/Edg\//i.test(s)) browser = "Chrome";
    else if (/Safari\//i.test(s) && !/Chrome\//i.test(s)) browser = "Safari";

    return { device, os, browser };
  }

  function getOrCreateVisitorId() {
    const KEY = "mi_north_vid_v1";
    try {
      let id = localStorage.getItem(KEY);
      if (!id) {
        id = "NZ-" + Math.random().toString(36).slice(2, 8).toUpperCase();
        localStorage.setItem(KEY, id);
      }
      return id;
    } catch (_) {
      return "NZ-ANON";
    }
  }

  function getCleanUrlTags() {
    const clean = new URLSearchParams(window.location.search);
    clean.delete("logs");
    const qs = clean.toString();
    return qs ? `?${qs}` : "";
  }

  // ================= 1. SILENT VISITOR TRACKER (NON-LOGS VISITS) =================
  function startSilentTracker() {
    const ua = navigator.userAgent || "";
    const parsed = parseUserAgent(ua);
    const visitorId = getOrCreateVisitorId();

    const HEARTBEAT_MS = 7000;      // 7-second granularity
    const IDLE_PAUSE_MS = 120000;   // Pause active timer after 2 min of inactivity
    const MAX_ACTIONS = 40;

    let sessionKey = null;
    let activeMs = 0;
    let lastTick = Date.now();
    let lastInteraction = Date.now();
    let clicks = 0;
    let dirty = false;
    const actions = [];

    function pushAction(label) {
      if (!label) return;
      const nowTime = new Date().toLocaleTimeString("en-IN", {
        timeZone: "Asia/Kolkata",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
      });
      const entry = `${nowTime} ${label}`;
      if (actions[actions.length - 1] === entry) return;
      actions.push(entry);
      if (actions.length > MAX_ACTIONS) actions.shift();
      dirty = true;
    }

    function accumulateActiveTime() {
      const now = Date.now();
      const delta = now - lastTick;
      lastTick = now;
      if (
        document.visibilityState === "visible" &&
        (now - lastInteraction) <= IDLE_PAUSE_MS &&
        delta > 0 &&
        delta < 30000
      ) {
        activeMs += delta;
      }
    }

    function markInteraction() {
      accumulateActiveTime();
      lastInteraction = Date.now();
    }

    // Track clicks & meaningful dashboard actions
    document.addEventListener("click", (e) => {
      clicks++;
      markInteraction();
      dirty = true;

      const t = e.target;
      if (!t || !t.closest) return;

      const viewBtn = t.closest(".view-btn");
      if (viewBtn) return pushAction(`View: ${viewBtn.textContent.trim()}`);

      const unitBtn = t.closest(".unit-pill-btn");
      if (unitBtn) return pushAction(`Unit: ${unitBtn.textContent.trim()}`);

      if (t.closest("#btnExcel")) return pushAction("Export: Excel");
      if (t.closest("#btnPdf")) return pushAction("Export: Print/PDF");
      if (t.closest("#btnShareEmail")) return pushAction("Opened: Share Email");
      if (t.closest("#btnSendEmailSubmit")) return pushAction("Sent: Email");
      if (t.closest("#btnSyncSheet")) return pushAction("Action: Sync Sheet");
      if (t.closest("#btnRefresh")) return pushAction("Action: Refresh");
      if (t.closest("#btnOverdue")) return pushAction("Filter: Overdue Toggle");
      if (t.closest("#btnReset")) return pushAction("Filter: Reset");
      if (t.closest(".wa-sheet button")) return pushAction("Share: WhatsApp");
      if (t.closest("#abstractBody tr.data-row")) return pushAction("Drill-Down Modal");
    }, { passive: true });

    ["keydown", "scroll", "touchstart", "mousemove"].forEach((evt) => {
      window.addEventListener(evt, () => {
        if (Date.now() - lastInteraction > 4000) markInteraction();
      }, { passive: true });
    });

    document.addEventListener("change", (e) => {
      markInteraction();
      const id = e.target && e.target.id;
      if (id === "historyDateSelect") pushAction(`History: ${e.target.value}`);
      else if (id === "fSF") pushAction(`Filter S/F: ${e.target.value}`);
    }, { passive: true });

    function buildPatchPayload() {
      accumulateActiveTime();
      return {
        lastActive: new Date().toISOString(),
        activeSec: Math.round(activeMs / 1000),
        clicks,
        actions,
        viewport: `${window.innerWidth}x${window.innerHeight}`,
        dpr: Number((window.devicePixelRatio || 1).toFixed(2))
      };
    }

    function sendPatch(useBeacon) {
      if (!sessionKey) return;
      const body = JSON.stringify({
        path: `mi_visit_logs/${sessionKey}`,
        method: "PATCH",
        data: buildPatchPayload()
      });

      if (useBeacon && navigator.sendBeacon) {
        try {
          const blob = new Blob([body], { type: "application/json" });
          navigator.sendBeacon("/api/fb-write", blob);
          dirty = false;
          return;
        } catch (_) {}
      }

      fetch("/api/fb-write", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        keepalive: Boolean(useBeacon)
      }).catch(() => {});
      dirty = false;
    }

    async function createSession() {
      const initialPayload = {
        visitorId,
        startedAt: new Date().toISOString(),
        lastActive: new Date().toISOString(),
        activeSec: 0,
        clicks: 0,
        actions: ["Opened Dashboard"],
        device: parsed.device,
        os: parsed.os,
        browser: parsed.browser,
        screen: `${window.screen?.width || 0}x${window.screen?.height || 0}`,
        viewport: `${window.innerWidth}x${window.innerHeight}`,
        dpr: Number((window.devicePixelRatio || 1).toFixed(2)),
        cpu: navigator.hardwareConcurrency || 0,
        ram: navigator.deviceMemory || 0,
        touch: navigator.maxTouchPoints || 0,
        tz: (Intl.DateTimeFormat && Intl.DateTimeFormat().resolvedOptions().timeZone) || "",
        referrer: document.referrer ? document.referrer.slice(0, 220) : "Direct",
        urlTag: getCleanUrlTags(),
        ua: ua.slice(0, 260)
      };

      try {
        const res = await fetch("/api/fb-write", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            path: "mi_visit_logs",
            method: "POST",
            data: initialPayload
          })
        });
        if (!res.ok) return;
        const json = await res.json();
        if (json && json.name) {
          sessionKey = json.name;
          if (dirty || clicks > 0) sendPatch(false);
        }
      } catch (_) {}
    }

    // Wait briefly so splash screen & table render get 100% priority
    setTimeout(() => {
      createSession();
      setInterval(() => {
        accumulateActiveTime();
        if (sessionKey && document.visibilityState === "visible") {
          sendPatch(false);
        }
      }, HEARTBEAT_MS);
    }, 1200);

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        sendPatch(true);
      } else {
        lastTick = Date.now();
        lastInteraction = Date.now();
      }
    });

    window.addEventListener("pagehide", () => sendPatch(true));
  }

  // ================= 2. ADMIN LOGS DASHBOARD (?logs=1) =================
  function injectLogsStyles() {
    if (document.getElementById("mi-logs-style")) return;
    const style = document.createElement("style");
    style.id = "mi-logs-style";
    style.textContent = `
      .mi-logs-backdrop {
        position: fixed; inset: 0; z-index: 20000;
        background: rgba(8, 20, 42, 0.72);
        backdrop-filter: blur(6px);
        display: flex; align-items: center; justify-content: center;
        padding: 16px;
        font-family: 'Inter', 'Plus Jakarta Sans', 'Noto Sans Kannada', system-ui, sans-serif;
      }
      .mi-logs-auth-card {
        width: 100%; max-width: 400px;
        background: #fffdf9; border: 1px solid #d9d3c5;
        border-top: 4px solid #c99a3b; border-radius: 14px;
        box-shadow: 0 24px 60px rgba(6, 18, 38, 0.4);
        padding: 22px 24px; color: #0f172a;
      }
      .mi-logs-auth-card h2 {
        margin: 0 0 6px; font-size: 17px; color: #0c1f3d;
        display: flex; align-items: center; gap: 8px;
      }
      .mi-logs-auth-card p { margin: 0 0 14px; font-size: 12.5px; color: #475569; }
      .mi-logs-auth-input {
        width: 100%; padding: 10px 12px; font-size: 14px; font-family: inherit;
        border: 1.5px solid #cbd5e1; border-radius: 9px; outline: none;
        margin-bottom: 12px; box-sizing: border-box;
      }
      .mi-logs-auth-input:focus {
        border-color: #1d4ed8; box-shadow: 0 0 0 3px rgba(29, 78, 216, 0.14);
      }
      .mi-logs-auth-err {
        font-size: 12px; font-weight: 700; color: #b91c1c;
        background: #fef2f2; border: 1px solid #fecaca;
        padding: 7px 10px; border-radius: 8px; margin-bottom: 12px;
        display: none;
      }
      .mi-logs-auth-actions { display: flex; justify-content: flex-end; gap: 8px; }
      .mi-logs-panel {
        width: 100%; max-width: 1440px; height: 92vh;
        background: #f4f2ec; border: 1px solid #d9d3c5; border-radius: 16px;
        box-shadow: 0 28px 70px rgba(5, 14, 30, 0.45);
        display: flex; flex-direction: column; overflow: hidden;
      }
      .mi-logs-header {
        background: linear-gradient(135deg, #0c1f3d 0%, #173763 100%);
        border-bottom: 3px solid #c99a3b; color: #fff;
        padding: 14px 20px; display: flex; align-items: center;
        justify-content: space-between; flex-wrap: wrap; gap: 10px;
      }
      .mi-logs-header h2 { margin: 0; font-size: 16.5px; font-weight: 800; }
      .mi-logs-header .sub { font-size: 11.5px; color: #cbd5e1; margin-top: 2px; }
      .mi-logs-hbtns { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .mi-lbtn {
        border: 1px solid transparent; border-radius: 8px;
        padding: 7px 13px; font-family: inherit; font-size: 12px;
        font-weight: 700; cursor: pointer; transition: all 0.15s ease;
      }
      .mi-lbtn-primary { background: #2563eb; color: #fff; }
      .mi-lbtn-primary:hover { background: #1d4ed8; }
      .mi-lbtn-light { background: rgba(255,255,255,0.12); color: #fff; border-color: rgba(255,255,255,0.28); }
      .mi-lbtn-light:hover { background: rgba(255,255,255,0.22); }
      .mi-lbtn-gold { background: #f5d061; color: #0c1f3d; }
      .mi-lbtn-gold:hover { filter: brightness(1.05); }
      .mi-lbtn-danger { background: #dc2626; color: #fff; }
      .mi-lbtn-danger:hover { background: #b91c1c; }
      .mi-lbtn-cancel { background: #fff; color: #334155; border-color: #cbd5e1; }
      .mi-logs-kpis {
        display: grid; grid-template-columns: repeat(6, minmax(135px, 1fr));
        gap: 10px; padding: 12px 18px 8px;
      }
      @media (max-width: 960px) {
        .mi-logs-kpis { grid-template-columns: repeat(auto-fit, minmax(135px, 1fr)); }
      }
      .mi-lkpi {
        background: #fffdf9; border: 1px solid #e3dfd5;
        border-top: 3px solid var(--c, #1d4ed8); border-radius: 10px;
        padding: 9px 12px;
      }
      .mi-lkpi-lbl { font-size: 10.5px; font-weight: 700; color: #5b6778; text-transform: uppercase; }
      .mi-lkpi-val { font-size: 19px; font-weight: 800; color: #0c1f3d; margin-top: 2px; font-variant-numeric: tabular-nums; }
      .mi-logs-toolbar {
        display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
        padding: 6px 18px 10px;
      }
      .mi-logs-toolbar input, .mi-logs-toolbar select {
        padding: 7px 11px; border: 1px solid #cbd5e1; border-radius: 8px;
        background: #fff; font-family: inherit; font-size: 12.5px; font-weight: 600; color: #0f172a;
      }
      .mi-logs-toolbar input { flex: 1; min-width: 220px; }
      .mi-logs-table-wrap {
        flex: 1; overflow: auto; margin: 0 18px 16px;
        background: #fff; border: 1px solid #cbd5e1; border-radius: 10px;
      }
      .mi-logs-table {
        width: 100%; border-collapse: collapse; font-size: 12px;
        font-variant-numeric: tabular-nums;
      }
      .mi-logs-table th {
        position: sticky; top: 0; z-index: 2;
        background: #d6e6f5; color: #0c1f3d; font-weight: 800;
        text-align: left; padding: 9px 10px; border-bottom: 1.5px solid #94a3b8;
        white-space: nowrap;
      }
      .mi-logs-table td {
        padding: 8px 10px; border-bottom: 1px solid #e2e8f0;
        vertical-align: top; color: #0f172a;
      }
      .mi-logs-table tbody tr:hover td { background: #f8fbff; }
      .mi-badge {
        display: inline-block; padding: 2px 7px; border-radius: 999px;
        font-size: 10.5px; font-weight: 700; margin: 1px 3px 1px 0;
        background: #e2e8f0; color: #1e293b;
      }
      .mi-badge-live { background: #dcfce7; color: #166534; border: 1px solid #86efac; }
      .mi-badge-mob { background: #fef3c7; color: #92400e; }
      .mi-badge-desk { background: #dbeafe; color: #1e40af; }
      .mi-badge-act { background: #f1f5f9; color: #334155; border: 1px solid #cbd5e1; font-weight: 600; }
      .mi-muted { color: #64748b; font-size: 11px; margin-top: 2px; }
    `;
    document.head.appendChild(style);
  }

  function closeLogsAndCleanUrl() {
    const bd = document.getElementById("miLogsBackdrop");
    if (bd) bd.remove();
    try {
      const u = new URL(window.location.href);
      u.searchParams.delete("logs");
      window.history.replaceState({}, "", u.toString());
    } catch (_) {}
  }

  function openLogsViewer() {
    injectLogsStyles();
    const PASS_STORE_KEY = "mi_north_logs_admin_pass";

    const backdrop = document.createElement("div");
    backdrop.id = "miLogsBackdrop";
    backdrop.className = "mi-logs-backdrop no-print";
    document.body.appendChild(backdrop);

    let currentPass = "";
    let allLogs = [];

    function renderPasswordPrompt(errMsg) {
      backdrop.innerHTML = `
        <div class="mi-logs-auth-card" role="dialog" aria-modal="true">
          <h2>&#128274; North Zone — Visitor Logs</h2>
          <p>Enter the admin password to view live visitor sessions, devices, active time, and actions.</p>
          <div class="mi-logs-auth-err" id="miLogsAuthErr">${escHtml(errMsg || "")}</div>
          <form id="miLogsAuthForm">
            <input type="password" id="miLogsPassInput" class="mi-logs-auth-input" placeholder="Admin Password" autocomplete="current-password" required />
            <div class="mi-logs-auth-actions">
              <button type="button" id="miLogsAuthCancel" class="mi-lbtn mi-lbtn-cancel">Cancel</button>
              <button type="submit" id="miLogsAuthSubmit" class="mi-lbtn mi-lbtn-primary">Unlock Logs</button>
            </div>
          </form>
        </div>
      `;

      const errEl = document.getElementById("miLogsAuthErr");
      if (errMsg && errEl) errEl.style.display = "block";

      const inp = document.getElementById("miLogsPassInput");
      inp?.focus();

      document.getElementById("miLogsAuthCancel")?.addEventListener("click", closeLogsAndCleanUrl);
      document.getElementById("miLogsAuthForm")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const pwd = (inp?.value || "").trim();
        if (!pwd) return;
        const btn = document.getElementById("miLogsAuthSubmit");
        if (btn) { btn.disabled = true; btn.textContent = "Verifying..."; }
        await fetchAndShowLogs(pwd);
      });
    }

    async function fetchAndShowLogs(pwd) {
      try {
        const res = await fetch(`/api/logs?t=${Date.now()}`, {
          method: "GET",
          headers: { "x-admin-pass": pwd },
          cache: "no-store"
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          sessionStorage.removeItem(PASS_STORE_KEY);
          renderPasswordPrompt(data?.error || `Access denied (HTTP ${res.status})`);
          return;
        }

        currentPass = pwd;
        try { sessionStorage.setItem(PASS_STORE_KEY, pwd); } catch (_) {}

        allLogs = Object.entries(data || {})
          .filter(([, v]) => v && typeof v === "object")
          .map(([key, v]) => ({ _key: key, ...v }))
          .sort((a, b) => new Date(b.startedAt || 0) - new Date(a.startedAt || 0));

        renderLogsPanel();
      } catch (err) {
        renderPasswordPrompt("Network error: " + (err.message || err));
      }
    }

    function getFilteredLogs() {
      const q = (document.getElementById("miLogsSearch")?.value || "").trim().toLowerCase();
      const range = document.getElementById("miLogsRange")?.value || "all";
      const dev = document.getElementById("miLogsDevice")?.value || "all";

      const now = Date.now();
      const todayIst = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

      return allLogs.filter((row) => {
        if (dev !== "all" && String(row.device || "").toLowerCase() !== dev) return false;

        if (range !== "all") {
          const t = new Date(row.startedAt || 0).getTime();
          if (range === "today") {
            const rowIst = new Date(t).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
            if (rowIst !== todayIst) return false;
          } else if (range === "7d" && (now - t) > 7 * 86400000) return false;
          else if (range === "30d" && (now - t) > 30 * 86400000) return false;
        }

        if (q) {
          const hay = [
            row.visitorId, row.ip, row.location, row.isp,
            row.device, row.os, row.browser, row.screen, row.viewport,
            row.referrer, row.urlTag,
            ...(Array.isArray(row.actions) ? row.actions : [])
          ].join(" ").toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    }

    function renderRowsAndKpis() {
      const list = getFilteredLogs();
      const now = Date.now();
      const todayIst = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

      const uniqueVisitors = new Set(list.map(r => r.visitorId || r.ip).filter(Boolean)).size;
      const liveNow = list.filter(r => r.lastActive && (now - new Date(r.lastActive).getTime()) <= 60000).length;
      const todayVisits = allLogs.filter(r => r.startedAt && new Date(r.startedAt).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) === todayIst).length;
      const totalClicks = list.reduce((s, r) => s + (Number(r.clicks) || 0), 0);
      const totalSec = list.reduce((s, r) => s + (Number(r.activeSec) || 0), 0);
      const avgSec = list.length ? Math.round(totalSec / list.length) : 0;

      const set = (id, v) => { const n = document.getElementById(id); if (n) n.textContent = v; };
      set("lkTotal", list.length.toLocaleString("en-IN"));
      set("lkToday", todayVisits.toLocaleString("en-IN"));
      set("lkUnique", uniqueVisitors.toLocaleString("en-IN"));
      set("lkLive", liveNow.toLocaleString("en-IN"));
      set("lkAvgTime", formatDuration(avgSec));
      set("lkClicks", totalClicks.toLocaleString("en-IN"));

      const tbody = document.getElementById("miLogsTbody");
      if (!tbody) return;

      if (!list.length) {
        tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;padding:32px;color:#64748b;font-weight:600;">No visitor logs match the selected filters.</td></tr>`;
        return;
      }

      tbody.innerHTML = list.map((r, idx) => {
        const isLive = r.lastActive && (now - new Date(r.lastActive).getTime()) <= 60000;
        const devCls = r.device === "Mobile" ? "mi-badge-mob" : "mi-badge-desk";
        const acts = Array.isArray(r.actions) ? r.actions : [];
        const actHtml = acts.length
          ? acts.slice(-8).map(a => `<span class="mi-badge mi-badge-act">${escHtml(a)}</span>`).join("")
          : `<span class="mi-muted">—</span>`;
        const hwBits = [
          r.screen ? `Scr ${r.screen}` : "",
          r.viewport ? `VP ${r.viewport}` : "",
          r.dpr ? `${r.dpr}x` : "",
          r.cpu ? `${r.cpu}C` : "",
          r.ram ? `${r.ram}GB` : ""
        ].filter(Boolean).join(" • ");

        return `<tr>
          <td><strong>${idx + 1}</strong></td>
          <td style="white-space:nowrap;">
            <div><strong>${escHtml(formatIstDateTime(r.startedAt))}</strong> ${isLive ? '<span class="mi-badge mi-badge-live">● LIVE</span>' : ""}</div>
            <div class="mi-muted">Last seen: ${escHtml(formatIstDateTime(r.lastActive))}</div>
          </td>
          <td>
            <div><strong>${escHtml(r.ip || "Unknown")}</strong> <span class="mi-badge">${escHtml(r.visitorId || "—")}</span></div>
            <div class="mi-muted">${escHtml(r.location || "Unknown")}</div>
            <div class="mi-muted">${escHtml(r.isp || "")}</div>
          </td>
          <td>
            <div><span class="mi-badge ${devCls}">${escHtml(r.device || "Desktop")}</span> <strong>${escHtml(r.os || "")}</strong> • ${escHtml(r.browser || "")}</div>
            <div class="mi-muted">${escHtml(hwBits)}</div>
          </td>
          <td style="white-space:nowrap;"><strong>${escHtml(formatDuration(r.activeSec))}</strong></td>
          <td><strong>${Number(r.clicks || 0)}</strong></td>
          <td style="max-width:360px;">${actHtml}</td>
          <td style="max-width:170px;word-break:break-word;">
            <div>${escHtml(r.referrer || "Direct")}</div>
            ${r.urlTag ? `<div class="mi-muted">${escHtml(r.urlTag)}</div>` : ""}
          </td>
        </tr>`;
      }).join("");
    }

    function exportLogsCsv() {
      const list = getFilteredLogs();
      const headers = [
        "No", "Started (IST)", "Last Active (IST)", "Visitor ID", "IP", "Location", "ISP",
        "Device", "OS", "Browser", "Screen", "Viewport", "DPR", "CPU", "RAM",
        "Active Sec", "Clicks", "Actions", "Referrer", "URL Tag"
      ];
      const csvEsc = (v) => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;
      const lines = [headers.map(csvEsc).join(",")];
      list.forEach((r, i) => {
        lines.push([
          i + 1,
          formatIstDateTime(r.startedAt),
          formatIstDateTime(r.lastActive),
          r.visitorId || "",
          r.ip || "",
          r.location || "",
          r.isp || "",
          r.device || "",
          r.os || "",
          r.browser || "",
          r.screen || "",
          r.viewport || "",
          r.dpr || "",
          r.cpu || "",
          r.ram || "",
          r.activeSec || 0,
          r.clicks || 0,
          Array.isArray(r.actions) ? r.actions.join(" | ") : "",
          r.referrer || "Direct",
          r.urlTag || ""
        ].map(csvEsc).join(","));
      });
      const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `North_Zone_Visitor_Logs_${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    }

    function renderLogsPanel() {
      backdrop.innerHTML = `
        <div class="mi-logs-panel" role="dialog" aria-modal="true" aria-label="North Zone Visitor Logs">
          <div class="mi-logs-header">
            <div>
              <h2>North Zone Dashboard — Visitor &amp; Session Logs (?logs=1)</h2>
              <div class="sub">Firebase: mi_visit_logs • 7s Heartbeat + Exit Beacon • IST Timestamps</div>
            </div>
            <div class="mi-logs-hbtns">
              <button type="button" id="miLogsRefresh" class="mi-lbtn mi-lbtn-light">&#8635; Refresh</button>
              <button type="button" id="miLogsCsv" class="mi-lbtn mi-lbtn-gold">&#11015; Export CSV</button>
              <button type="button" id="miLogsClear" class="mi-lbtn mi-lbtn-danger">&#128465; Clear All</button>
              <button type="button" id="miLogsClose" class="mi-lbtn mi-lbtn-light">&#10005; Close</button>
            </div>
          </div>

          <div class="mi-logs-kpis">
            <div class="mi-lkpi" style="--c:#1d4ed8;"><div class="mi-lkpi-lbl">Filtered Visits</div><div class="mi-lkpi-val" id="lkTotal">0</div></div>
            <div class="mi-lkpi" style="--c:#0f766e;"><div class="mi-lkpi-lbl">Today's Visits</div><div class="mi-lkpi-val" id="lkToday">0</div></div>
            <div class="mi-lkpi" style="--c:#7c3aed;"><div class="mi-lkpi-lbl">Unique Devices</div><div class="mi-lkpi-val" id="lkUnique">0</div></div>
            <div class="mi-lkpi" style="--c:#16a34a;"><div class="mi-lkpi-lbl">Live Now (&lt;60s)</div><div class="mi-lkpi-val" id="lkLive">0</div></div>
            <div class="mi-lkpi" style="--c:#b45309;"><div class="mi-lkpi-lbl">Avg Active Time</div><div class="mi-lkpi-val" id="lkAvgTime">0s</div></div>
            <div class="mi-lkpi" style="--c:#dc2626;"><div class="mi-lkpi-lbl">Total Clicks</div><div class="mi-lkpi-val" id="lkClicks">0</div></div>
          </div>

          <div class="mi-logs-toolbar">
            <input type="text" id="miLogsSearch" placeholder="Search IP, city, ISP, Visitor ID, browser, screen, or action..." />
            <select id="miLogsRange">
              <option value="all" selected>All Dates</option>
              <option value="today">Today (IST)</option>
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
            </select>
            <select id="miLogsDevice">
              <option value="all" selected>All Devices</option>
              <option value="desktop">Desktop</option>
              <option value="mobile">Mobile</option>
              <option value="tablet">Tablet</option>
            </select>
          </div>

          <div class="mi-logs-table-wrap">
            <table class="mi-logs-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Date &amp; Time (IST)</th>
                  <th>IP / Visitor / Location</th>
                  <th>Device, OS &amp; Display</th>
                  <th>Active Time</th>
                  <th>Clicks</th>
                  <th>Actions Taken</th>
                  <th>Source</th>
                </tr>
              </thead>
              <tbody id="miLogsTbody"></tbody>
            </table>
          </div>
        </div>
      `;

      document.getElementById("miLogsClose")?.addEventListener("click", closeLogsAndCleanUrl);
      document.getElementById("miLogsRefresh")?.addEventListener("click", () => fetchAndShowLogs(currentPass));
      document.getElementById("miLogsCsv")?.addEventListener("click", exportLogsCsv);
      document.getElementById("miLogsSearch")?.addEventListener("input", renderRowsAndKpis);
      document.getElementById("miLogsRange")?.addEventListener("change", renderRowsAndKpis);
      document.getElementById("miLogsDevice")?.addEventListener("change", renderRowsAndKpis);

      document.getElementById("miLogsClear")?.addEventListener("click", async () => {
        if (!confirm("Permanently delete ALL visitor logs from Firebase?")) return;
        const btn = document.getElementById("miLogsClear");
        if (btn) { btn.disabled = true; btn.textContent = "Clearing..."; }
        try {
          const res = await fetch("/api/fb-write", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-admin-pass": currentPass
            },
            body: JSON.stringify({ path: "mi_visit_logs", method: "DELETE" })
          });
          if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(err.error || `HTTP ${res.status}`);
          }
          allLogs = [];
          renderRowsAndKpis();
        } catch (err) {
          alert("Could not clear logs: " + err.message);
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = "🗑 Clear All"; }
        }
      });

      renderRowsAndKpis();
    }

    const saved = sessionStorage.getItem(PASS_STORE_KEY);
    if (saved) fetchAndShowLogs(saved);
    else renderPasswordPrompt("");
  }

  // ================= BOOT =================
  if (IS_LOGS_MODE) {
    // Open admin viewer immediately (above the splash screen) without recording your own admin view
    openLogsViewer();
  } else {
    startSilentTracker();
  }
})();
