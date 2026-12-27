/* =====================================================================
   North Zone — Detailed Visitor Telemetry & Private Admin Logs (?logs=1)
   Exact parity with WD (ae-aee-overdue) Visitor Logs layout & metrics:
   - PC-XXXXXX Visitor ID + per-device visit counter (#N)
   - Full Browser/OS versions, Touch points, Screen/Cores/RAM, WebGL GPU
   - Per-View Page Flow cards (duration, minutes, clicks, scroll %, IST timestamps)
   - Active Filters, Exports, Unit, Snapshot & Data Source badges
   - Download Excel (.xlsx) + Refresh + Clear Logs + Back to Dashboard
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
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: true
    }).formatToParts(d);
    const map = {};
    parts.forEach(p => { map[p.type] = p.value; });
    const dayPeriod = (map.dayPeriod || "").toLowerCase();
    return `${map.day} ${map.month} ${map.year}, ${map.hour}:${map.minute}:${map.second} ${dayPeriod}`.trim();
  }

  function formatIstTimeOnly(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    return d.toLocaleTimeString("en-IN", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: true
    }).toLowerCase();
  }

  function formatDuration(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    const rem = s % 60;
    if (m < 60) return rem ? `${m}m ${rem}s` : `${m}m`;
    const h = Math.floor(m / 60);
    const rm = m % 60;
    return rm ? `${h}h ${rm}m` : `${h}h`;
  }

  function parseUserAgentDetailed(ua) {
    const s = String(ua || "");
    let device = "Desktop / PC";
    if (/iPad|Tablet|PlayBook|Silk/i.test(s) || (/Android/i.test(s) && !/Mobile/i.test(s))) {
      device = "Tablet";
    } else if (/Mobile|Android.*Mobile|iPhone|iPod|BlackBerry|IEMobile|Opera Mini/i.test(s)) {
      device = "Mobile";
    }

    let os = "Unknown OS";
    let m;
    if ((m = s.match(/Windows NT (\d+\.\d+)/i))) {
      const nt = m[1];
      os = nt === "10.0" ? "Windows 10" : nt === "6.3" ? "Windows 8.1" : nt === "6.1" ? "Windows 7" : `Windows ${nt}`;
    } else if ((m = s.match(/Android\s+([\d.]+)/i))) {
      os = `Android ${m[1]}`;
    } else if ((m = s.match(/(?:iPhone|CPU)\s+OS\s+([\d_]+)/i))) {
      os = `iOS ${m[1].replace(/_/g, ".")}`;
    } else if ((m = s.match(/Mac OS X\s+([\d_]+)/i))) {
      os = `macOS ${m[1].replace(/_/g, ".")}`;
    } else if (/CrOS/i.test(s)) {
      os = "ChromeOS";
    } else if (/Linux/i.test(s)) {
      os = "Linux";
    }

    let browser = "Unknown";
    if ((m = s.match(/Edg\/([\d.]+)/i))) browser = `Edge ${m[1]}`;
    else if ((m = s.match(/OPR\/([\d.]+)/i))) browser = `Opera ${m[1]}`;
    else if ((m = s.match(/Firefox\/([\d.]+)/i))) browser = `Firefox ${m[1]}`;
    else if ((m = s.match(/Chrome\/([\d.]+)/i))) browser = `Chrome ${m[1]}`;
    else if ((m = s.match(/Version\/([\d.]+).*Safari/i))) browser = `Safari ${m[1]}`;
    else if (/Safari/i.test(s)) browser = "Safari";

    return { device, os, browser };
  }

  function detectGpuRenderer() {
    try {
      const canvas = document.createElement("canvas");
      const gl = canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
      if (!gl) return "";
      const ext = gl.getExtension("WEBGL_debug_renderer_info");
      let renderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      renderer = String(renderer || "").trim();
      return renderer.length > 110 ? renderer.slice(0, 108) + "…" : renderer;
    } catch (_) {
      return "";
    }
  }

  function getOrCreateVisitorIdentity() {
    const ID_KEY = "mi_north_vid_v2";
    const CNT_KEY = "mi_north_vcount_v2";
    try {
      let id = localStorage.getItem(ID_KEY);
      if (!id) {
        const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
        let code = "";
        for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
        id = "PC-" + code;
        localStorage.setItem(ID_KEY, id);
      }
      const nextCount = (parseInt(localStorage.getItem(CNT_KEY) || "0", 10) || 0) + 1;
      localStorage.setItem(CNT_KEY, String(nextCount));
      return { visitorId: id, visitNum: nextCount };
    } catch (_) {
      return { visitorId: "PC-ANON", visitNum: 1 };
    }
  }

  function getActiveViewLabel() {
    const active = document.querySelector(".view-btn.active");
    return active ? active.textContent.trim() : "Division Wise";
  }

  function computeCurrentScrollPct() {
    let best = 0;
    try {
      const doc = document.documentElement;
      const body = document.body;
      const scrollTop = window.scrollY || doc.scrollTop || body.scrollTop || 0;
      const maxWin = Math.max(0, (doc.scrollHeight || 0) - window.innerHeight);
      if (maxWin > 20) {
        best = Math.max(best, Math.round((scrollTop / maxWin) * 100));
      } else if (doc.scrollHeight > 0) {
        best = Math.max(best, Math.round((window.innerHeight / doc.scrollHeight) * 100));
      }
      const wrap = document.getElementById("tableWrap");
      if (wrap && wrap.scrollHeight > wrap.clientHeight + 20) {
        const wPct = Math.round(((wrap.scrollTop + wrap.clientHeight) / wrap.scrollHeight) * 100);
        best = Math.max(best, wPct);
      }
    } catch (_) {}
    return Math.max(0, Math.min(100, best));
  }

  // ================= 1. SILENT VISITOR TRACKER (NON-LOGS VISITS) =================
  function startSilentTracker() {
    const ua = navigator.userAgent || "";
    const parsed = parseUserAgentDetailed(ua);
    const { visitorId, visitNum } = getOrCreateVisitorIdentity();
    const gpu = detectGpuRenderer();
    const touchPts = Number(navigator.maxTouchPoints || 0);
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection || {};
    const netType = conn.type || conn.effectiveType || "";

    const HEARTBEAT_MS = 7000;      // 7-second granularity
    const IDLE_PAUSE_MS = 120000;   // Pause active timer after 2 min of inactivity
    const MAX_SEGMENTS = 25;

    const hadLocalCache = Boolean(localStorage.getItem("mi_north_zone_cache_v3"));
    let dataSource = hadLocalCache ? "Saved Browser Snapshot (Newer)" : "Firebase Live Cloud Snapshot ✓";

    let sessionKey = null;
    let totalActiveMs = 0;
    let totalClicks = 0;
    let maxScrollPct = 0;
    let lastTick = Date.now();
    let lastInteraction = Date.now();

    const filtersUsed = new Set();
    const exportsUsed = new Set();
    let activeUnitLabel = "ಲಕ್ಷ (L)";
    let activeSnapshotLabel = "";

    // Per-page / view flow segments
    const startIso = new Date().toISOString();
    const pageSegments = [{
      name: getActiveViewLabel(),
      startTs: startIso,
      endTs: startIso,
      activeMs: 0,
      clicks: 0,
      maxScroll: computeCurrentScrollPct()
    }];
    maxScrollPct = pageSegments[0].maxScroll;

    function currentSeg() {
      return pageSegments[pageSegments.length - 1];
    }

    function accumulateActiveTime() {
      const now = Date.now();
      const delta = now - lastTick;
      lastTick = now;
      const seg = currentSeg();
      if (
        document.visibilityState === "visible" &&
        (now - lastInteraction) <= IDLE_PAUSE_MS &&
        delta > 0 &&
        delta < 30000
      ) {
        totalActiveMs += delta;
        if (seg) {
          seg.activeMs += delta;
          seg.endTs = new Date(now).toISOString();
        }
      }
    }

    function markInteraction() {
      accumulateActiveTime();
      lastInteraction = Date.now();
    }

    function updateScrollTracking() {
      const pct = computeCurrentScrollPct();
      if (pct > maxScrollPct) maxScrollPct = pct;
      const seg = currentSeg();
      if (seg && pct > seg.maxScroll) seg.maxScroll = pct;
    }

    function switchSegment(newName) {
      if (!newName) return;
      accumulateActiveTime();
      const seg = currentSeg();
      if (seg && seg.name === newName) return;
      const nowIso = new Date().toISOString();
      if (seg) seg.endTs = nowIso;

      const initScroll = computeCurrentScrollPct();
      pageSegments.push({
        name: newName,
        startTs: nowIso,
        endTs: nowIso,
        activeMs: 0,
        clicks: 0,
        maxScroll: initScroll
      });
      if (pageSegments.length > MAX_SEGMENTS) pageSegments.shift();
      if (initScroll > maxScrollPct) maxScrollPct = initScroll;
    }

    function captureCurrentFilters() {
      const showing = (document.getElementById("currentlyShowing")?.textContent || "").trim();
      const view = getActiveViewLabel();
      if (showing && showing !== "All Works") {
        filtersUsed.add(`${showing}`);
      } else if (view && view !== "Division Wise") {
        filtersUsed.add(`View: ${view}`);
      }
    }

    // Observe #syncTime to detect when Live Firebase snapshot replaces Browser Cache
    const syncEl = document.getElementById("syncTime");
    if (syncEl && window.MutationObserver) {
      let syncChanges = 0;
      new MutationObserver(() => {
        syncChanges++;
        const txt = (syncEl.textContent || "").trim();
        if (txt.startsWith("Snapshot:")) {
          dataSource = txt;
        } else if (txt.startsWith("Synced:")) {
          if (!hadLocalCache || syncChanges >= 2) {
            dataSource = "Firebase Live Cloud Snapshot ✓";
          }
        }
      }).observe(syncEl, { childList: true, characterData: true, subtree: true });
    }

    // Track clicks, view switches, filters & exports
    document.addEventListener("click", (e) => {
      markInteraction();
      totalClicks++;
      const seg = currentSeg();
      if (seg) seg.clicks++;

      const t = e.target;
      if (!t || !t.closest) return;

      const viewBtn = t.closest(".view-btn");
      if (viewBtn) {
        const label = viewBtn.textContent.trim();
        setTimeout(() => {
          switchSegment(label);
          captureCurrentFilters();
        }, 60);
        return;
      }

      const unitBtn = t.closest(".unit-pill-btn");
      if (unitBtn) {
        activeUnitLabel = unitBtn.textContent.trim();
        return;
      }

      if (t.closest("#btnExcel")) {
        exportsUsed.add(`Excel (${getActiveViewLabel()})`);
      } else if (t.closest("#btnPdf")) {
        exportsUsed.add(`Print / PDF (${getActiveViewLabel()})`);
      } else if (t.closest("#btnSendEmailSubmit")) {
        exportsUsed.add("Email Share");
      } else if (t.closest(".wa-sheet button[data-kind], #waText")) {
        exportsUsed.add("WhatsApp Share");
      } else if (t.closest("#btnSyncSheet")) {
        exportsUsed.add("Sync Sheet");
      } else if (t.closest("#btnOverdue")) {
        setTimeout(captureCurrentFilters, 80);
      } else if (t.closest("#abstractBody tr.data-row")) {
        const modalTitle = document.getElementById("modalTitle")?.textContent?.trim();
        exportsUsed.add(modalTitle ? `Drill-Down: ${modalTitle.slice(0, 32)}` : "Work Drill-Down");
      }
    }, { passive: true });

    document.addEventListener("change", (e) => {
      markInteraction();
      const target = e.target;
      if (!target) return;
      if (target.id === "historyDateSelect") {
        activeSnapshotLabel = target.value === "LIVE"
          ? ""
          : (target.options[target.selectedIndex]?.text || target.value);
      }
      setTimeout(captureCurrentFilters, 80);
    }, { passive: true });

    window.addEventListener("scroll", () => {
      updateScrollTracking();
      if (Date.now() - lastInteraction > 4000) markInteraction();
    }, { passive: true });

    const tableWrap = document.getElementById("tableWrap");
    if (tableWrap) {
      tableWrap.addEventListener("scroll", () => {
        updateScrollTracking();
        if (Date.now() - lastInteraction > 4000) markInteraction();
      }, { passive: true });
    }

    ["keydown", "touchstart", "mousemove"].forEach((evt) => {
      window.addEventListener(evt, () => {
        if (Date.now() - lastInteraction > 4000) markInteraction();
      }, { passive: true });
    });

    function serializeSegments() {
      return pageSegments.map(s => ({
        name: s.name,
        startTs: s.startTs,
        endTs: s.endTs,
        sec: Math.round((s.activeMs || 0) / 1000),
        clicks: s.clicks || 0,
        scroll: s.maxScroll || 0
      }));
    }

    function buildPatchPayload() {
      accumulateActiveTime();
      updateScrollTracking();
      captureCurrentFilters();
      return {
        lastActive: new Date().toISOString(),
        activeSec: Math.round(totalActiveMs / 1000),
        clicks: totalClicks,
        maxScroll: maxScrollPct,
        pageSegments: serializeSegments(),
        filters: [...filtersUsed].slice(-8),
        exports: [...exportsUsed].slice(-8),
        unit: activeUnitLabel,
        snapshot: activeSnapshotLabel,
        dataSource,
        viewport: `${window.innerWidth}×${window.innerHeight}`,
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
          return;
        } catch (_) {}
      }

      fetch("/api/fb-write", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        keepalive: Boolean(useBeacon)
      }).catch(() => {});
    }

    async function createSession() {
      updateScrollTracking();
      const initialPayload = {
        visitorId,
        visitNum,
        startedAt: startIso,
        lastActive: new Date().toISOString(),
        activeSec: Math.round(totalActiveMs / 1000),
        clicks: totalClicks,
        maxScroll: maxScrollPct,
        pageSegments: serializeSegments(),
        filters: [...filtersUsed],
        exports: [...exportsUsed],
        unit: activeUnitLabel,
        snapshot: activeSnapshotLabel,
        dataSource,
        device: parsed.device,
        os: parsed.os,
        browser: parsed.browser,
        screen: `${window.screen?.width || 0}×${window.screen?.height || 0}`,
        viewport: `${window.innerWidth}×${window.innerHeight}`,
        dpr: Number((window.devicePixelRatio || 1).toFixed(2)),
        cpu: navigator.hardwareConcurrency || 0,
        ram: navigator.deviceMemory || 0,
        gpu: gpu || "",
        touch: touchPts,
        netType,
        tz: (Intl.DateTimeFormat && Intl.DateTimeFormat().resolvedOptions().timeZone) || "",
        referrer: document.referrer ? document.referrer.slice(0, 220) : "Direct",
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
          if (totalClicks > 0) sendPatch(false);
        }
      } catch (_) {}
    }

    setTimeout(() => {
      createSession();
      setInterval(() => {
        accumulateActiveTime();
        if (sessionKey && document.visibilityState === "visible") {
          sendPatch(false);
        }
      }, HEARTBEAT_MS);
    }, 1000);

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

  // ================= 2. PRIVATE ADMIN LOGS PAGE (?logs=1) =================
  function injectLogsStyles() {
    if (document.getElementById("mi-wd-logs-style")) return;
    const style = document.createElement("style");
    style.id = "mi-wd-logs-style";
    style.textContent = `
      .vl-page-overlay {
        position: fixed; inset: 0; z-index: 25000;
        background: #f1f5f9;
        overflow: auto;
        padding: 16px 18px 28px;
        font-family: 'Inter', 'Plus Jakarta Sans', 'Noto Sans Kannada', system-ui, sans-serif;
        color: #0f172a;
        box-sizing: border-box;
      }
      .vl-auth-wrap {
        position: fixed; inset: 0; z-index: 25000;
        background: rgba(15, 23, 42, 0.72);
        backdrop-filter: blur(6px);
        display: flex; align-items: center; justify-content: center;
        padding: 16px;
        font-family: 'Inter', 'Plus Jakarta Sans', 'Noto Sans Kannada', system-ui, sans-serif;
      }
      .vl-auth-card {
        width: 100%; max-width: 400px;
        background: #ffffff; border: 1px solid #e2e8f0;
        border-top: 4px solid #f59e0b; border-radius: 14px;
        box-shadow: 0 24px 60px rgba(6, 18, 38, 0.4);
        padding: 22px 24px; color: #0f172a;
      }
      .vl-auth-card h2 { margin: 0 0 6px; font-size: 17px; font-weight: 800; color: #0f172a; }
      .vl-auth-card p { margin: 0 0 14px; font-size: 12.5px; color: #475569; }
      .vl-auth-input {
        width: 100%; padding: 10px 12px; font-size: 14px; font-family: inherit;
        border: 1.5px solid #cbd5e1; border-radius: 9px; outline: none;
        margin-bottom: 12px; box-sizing: border-box;
      }
      .vl-auth-input:focus { border-color: #2563eb; box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.14); }
      .vl-auth-err {
        font-size: 12px; font-weight: 700; color: #b91c1c;
        background: #fef2f2; border: 1px solid #fecaca;
        padding: 8px 10px; border-radius: 8px; margin-bottom: 12px;
        display: none;
      }
      .vl-auth-actions { display: flex; justify-content: flex-end; gap: 8px; }

      /* Header Bar (Matches WD Screenshot Exactly) */
      .vl-topbar {
        background: linear-gradient(135deg, #0f172a 0%, #172540 100%);
        color: #ffffff;
        border-radius: 14px;
        padding: 16px 22px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 12px;
        box-shadow: 0 8px 24px rgba(15, 23, 42, 0.16);
        margin-bottom: 14px;
      }
      .vl-topbar h1 {
        margin: 0;
        font-size: 19px;
        font-weight: 800;
        letter-spacing: -0.01em;
        color: #ffffff;
      }
      .vl-topbar-sub {
        margin-top: 4px;
        font-size: 12.5px;
        color: #cbd5e1;
        font-weight: 500;
      }
      .vl-topbar-btns {
        display: flex;
        align-items: center;
        gap: 10px;
        flex-wrap: wrap;
      }
      .vl-btn {
        border: 1px solid transparent;
        border-radius: 9px;
        padding: 9px 16px;
        font-family: inherit;
        font-size: 13px;
        font-weight: 700;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        transition: transform 0.12s ease, filter 0.15s ease;
        white-space: nowrap;
      }
      .vl-btn:hover:not(:disabled) { filter: brightness(1.07); transform: translateY(-1px); }
      .vl-btn:active:not(:disabled) { transform: translateY(0); }
      .vl-btn:disabled { opacity: 0.6; cursor: wait; }
      .vl-btn-blue { background: #2563eb; color: #ffffff; }
      .vl-btn-green { background: linear-gradient(135deg, #10b981 0%, #059669 100%); color: #ffffff; }
      .vl-btn-red { background: #dc2626; color: #ffffff; }
      .vl-btn-dark { background: rgba(255, 255, 255, 0.08); color: #ffffff; border-color: rgba(255, 255, 255, 0.25); }
      .vl-btn-cancel { background: #ffffff; color: #334155; border-color: #cbd5e1; }

      /* Main Table Card (Matches WD Screenshot Exactly) */
      .vl-table-card {
        background: #ffffff;
        border: 1px solid #cbd5e1;
        border-radius: 14px;
        overflow: hidden;
        box-shadow: 0 4px 18px rgba(15, 23, 42, 0.06);
      }
      .vl-table-scroll {
        width: 100%;
        overflow-x: auto;
      }
      .vl-table {
        width: 100%;
        border-collapse: collapse;
        font-size: 12.5px;
        line-height: 1.45;
        font-variant-numeric: tabular-nums;
      }
      .vl-table thead th {
        background: #dbeafe;
        color: #0f172a;
        font-weight: 800;
        text-align: center;
        padding: 13px 10px;
        border-bottom: 1.5px solid #93c5fd;
        border-right: 1px solid #bfdbfe;
        white-space: nowrap;
        font-size: 12.5px;
      }
      .vl-table thead th:last-child { border-right: none; }
      .vl-table tbody td {
        padding: 13px 11px;
        border-bottom: 1px solid #cbd5e1;
        border-right: 1px solid #e2e8f0;
        vertical-align: top;
        color: #0f172a;
        background: #ffffff;
      }
      .vl-table tbody td:last-child { border-right: none; }
      .vl-table tbody tr:last-child td { border-bottom: none; }
      .vl-table tbody tr:hover td { background: #fafcff; }

      .vl-col-num { text-align: center; font-weight: 800; width: 42px; vertical-align: middle !important; }
      .vl-col-dt { white-space: nowrap; min-width: 175px; }
      .vl-col-vid { white-space: nowrap; min-width: 118px; }
      .vl-col-ip { min-width: 145px; }
      .vl-col-isp { min-width: 175px; max-width: 230px; }
      .vl-col-dev { min-width: 140px; }
      .vl-col-specs { min-width: 195px; max-width: 260px; }
      .vl-col-time { white-space: nowrap; min-width: 125px; }
      .vl-col-flow { min-width: 320px; max-width: 440px; }
      .vl-col-meta { min-width: 215px; max-width: 290px; }

      .vl-bold { font-weight: 800; color: #0f172a; }
      .vl-muted { color: #64748b; font-size: 11.5px; }
      .vl-blue { color: #1d4ed8; font-weight: 700; }
      .vl-green { color: #059669; font-weight: 700; }
      .vl-touch { color: #2563eb; font-weight: 700; font-size: 12px; margin-top: 2px; }
      .vl-live-dot {
        display: inline-block; padding: 1px 6px; border-radius: 999px;
        background: #dcfce7; color: #166534; border: 1px solid #86efac;
        font-size: 10px; font-weight: 800; margin-left: 4px; vertical-align: middle;
      }

      /* Flow Sub-Cards */
      .vl-flow-head { font-size: 12px; color: #334155; margin-bottom: 6px; }
      .vl-seg-card {
        background: #f8fbff;
        border: 1px solid #bfdbfe;
        border-radius: 7px;
        padding: 6px 9px;
        margin-top: 5px;
        font-size: 12px;
        line-height: 1.4;
      }
      .vl-seg-name { color: #1d4ed8; font-weight: 800; }

      /* Metadata Pill Badges (FILTERS / EXPORTS / UNIT / ARCHIVE) */
      .vl-meta-row { margin-bottom: 6px; font-size: 12px; line-height: 1.45; }
      .vl-tag {
        display: inline-block;
        padding: 1px 6px;
        border-radius: 5px;
        font-size: 10px;
        font-weight: 800;
        letter-spacing: 0.3px;
        margin-right: 5px;
        vertical-align: middle;
      }
      .vl-tag-filter { background: #e0ecff; color: #1e40af; border: 1px solid #bfdbfe; }
      .vl-tag-export { background: #dcfce7; color: #166534; border: 1px solid #86efac; }
      .vl-tag-snap   { background: #fef3c7; color: #92400e; border: 1px solid #fde68a; }
      .vl-tag-unit   { background: #f3e8ff; color: #6b21a8; border: 1px solid #e9d5ff; }
      .vl-data-src   { font-size: 11.5px; color: #64748b; margin-top: 4px; }
    `;
    document.head.appendChild(style);
  }

  function closeLogsAndCleanUrl() {
    document.getElementById("vlAdminRoot")?.remove();
    try {
      const u = new URL(window.location.href);
      u.searchParams.delete("logs");
      window.history.replaceState({}, "", u.toString());
    } catch (_) {}
  }

  function openLogsViewer() {
    injectLogsStyles();
    const PASS_STORE_KEY = "mi_north_logs_admin_pass";

    const root = document.createElement("div");
    root.id = "vlAdminRoot";
    root.className = "no-print";
    document.body.appendChild(root);

    let currentPass = "";
    let allLogs = [];

    function renderPasswordPrompt(errMsg) {
      root.innerHTML = `
        <div class="vl-auth-wrap">
          <div class="vl-auth-card" role="dialog" aria-modal="true">
            <h2>&#128274; North Zone — Visitor Logs</h2>
            <p>Enter the admin password to view live visitor sessions, devices, PC specs, and page flow.</p>
            <div class="vl-auth-err" id="vlAuthErr">${escHtml(errMsg || "")}</div>
            <form id="vlAuthForm">
              <input type="password" id="vlPassInput" class="vl-auth-input" placeholder="Admin Password" autocomplete="current-password" required />
              <div class="vl-auth-actions">
                <button type="button" id="vlAuthCancel" class="vl-btn vl-btn-cancel">Cancel</button>
                <button type="submit" id="vlAuthSubmit" class="vl-btn vl-btn-blue">Unlock Logs</button>
              </div>
            </form>
          </div>
        </div>
      `;

      const errEl = document.getElementById("vlAuthErr");
      if (errMsg && errEl) errEl.style.display = "block";

      const inp = document.getElementById("vlPassInput");
      inp?.focus();

      document.getElementById("vlAuthCancel")?.addEventListener("click", closeLogsAndCleanUrl);
      document.getElementById("vlAuthForm")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const pwd = (inp?.value || "").trim();
        if (!pwd) return;
        const btn = document.getElementById("vlAuthSubmit");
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

        renderLogsView();
      } catch (err) {
        renderPasswordPrompt("Network error: " + (err.message || err));
      }
    }

    function normalizeSegments(r) {
      if (Array.isArray(r.pageSegments) && r.pageSegments.length) {
        return r.pageSegments;
      }
      // Fallback for older sessions captured before pageSegments existed
      return [{
        name: "Main Dashboard",
        startTs: r.startedAt,
        endTs: r.lastActive || r.startedAt,
        sec: Number(r.activeSec || 0),
        clicks: Number(r.clicks || 0),
        scroll: Number(r.maxScroll || 0)
      }];
    }

    function formatIspCell(r) {
      if (r.network && r.network !== "-" && r.network !== "Unknown") return r.network;
      if (r.isp && r.isp !== "-" && r.isp !== "Unknown") {
        return `Broadband / Office Wi-Fi — ${r.isp}`;
      }
      return "-";
    }

    function downloadExcelLogs() {
      const headers = [
        "#", "Date & Time (IST)", "Last Active (IST)", "Visitor ID", "Visit #",
        "IP", "Location", "ISP / Network", "Device", "OS", "Browser", "Touch",
        "Screen / Hardware", "GPU", "Total Active Time", "Active Sec", "Total Clicks",
        "Max Scroll %", "Page Flow", "Filters", "Exports", "Data Source"
      ];

      const rows = allLogs.map((r, idx) => {
        const segs = normalizeSegments(r);
        const flowText = segs.map(s => {
          const mins = (Number(s.sec || 0) / 60).toFixed(1);
          return `${s.name}: ${formatDuration(s.sec)} (${mins} min), ${s.clicks || 0} clicks, ${s.scroll || 0}%`;
        }).join(" | ");
        const hw = [
          r.screen || "",
          r.cpu ? `${r.cpu} cores` : "",
          r.ram ? `~${r.ram} GB` : ""
        ].filter(Boolean).join(" | ");
        const touchStr = Number(r.touch || 0) > 0 ? `Touch (${r.touch} pts)` : "No Touch (Mouse)";

        return [
          idx + 1,
          formatIstDateTime(r.startedAt),
          formatIstDateTime(r.lastActive),
          r.visitorId || "-",
          r.visitNum ? `#${r.visitNum}` : "",
          r.ip || "Unknown",
          r.location || "-",
          formatIspCell(r),
          r.device || "Desktop / PC",
          r.os || "-",
          r.browser || "-",
          touchStr,
          hw,
          r.gpu || "-",
          formatDuration(r.activeSec),
          Number(r.activeSec || 0),
          Number(r.clicks || 0),
          Number(r.maxScroll || 0),
          flowText,
          Array.isArray(r.filters) ? r.filters.join(" | ") : "",
          Array.isArray(r.exports) ? r.exports.join(", ") : "",
          r.dataSource || "Firebase Live Cloud Snapshot"
        ];
      });

      const stamp = new Date().toISOString().slice(0, 10);

      if (typeof window.XLSX !== "undefined") {
        const ws = window.XLSX.utils.aoa_to_sheet([headers, ...rows]);
        ws["!cols"] = [
          { wch: 5 }, { wch: 24 }, { wch: 24 }, { wch: 13 }, { wch: 8 },
          { wch: 16 }, { wch: 26 }, { wch: 36 }, { wch: 14 }, { wch: 14 }, { wch: 18 }, { wch: 16 },
          { wch: 24 }, { wch: 42 }, { wch: 14 }, { wch: 10 }, { wch: 11 },
          { wch: 12 }, { wch: 55 }, { wch: 32 }, { wch: 28 }, { wch: 28 }
        ];
        const wb = window.XLSX.utils.book_new();
        window.XLSX.utils.book_append_sheet(wb, ws, "Visitor_Logs");
        window.XLSX.writeFile(wb, `North_Zone_Visitor_Logs_${stamp}.xlsx`);
        return;
      }

      // Fallback CSV if XLSX hasn't loaded
      const csvEsc = v => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;
      const csv = "\uFEFF" + [headers, ...rows].map(line => line.map(csvEsc).join(",")).join("\n");
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `North_Zone_Visitor_Logs_${stamp}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    }

    function renderLogsView() {
      const now = Date.now();
      const totalVisits = allLogs.length;
      const uniqueDevices = new Set(allLogs.map(r => r.visitorId).filter(Boolean)).size;
      const uniqueIps = new Set(allLogs.map(r => r.ip).filter(ip => ip && ip !== "Unknown")).size;

      const rowsHtml = !allLogs.length
        ? `<tr><td colspan="10" style="text-align:center;padding:36px;color:#64748b;font-weight:700;">No visitor logs recorded yet. Open the dashboard normally in another tab to capture a session.</td></tr>`
        : allLogs.map((r, idx) => {
            const isLive = r.lastActive && (now - new Date(r.lastActive).getTime()) <= 60000;
            const segs = normalizeSegments(r);
            const flowNames = segs.map(s => s.name).join(" → ");
            const maxScroll = Math.max(Number(r.maxScroll || 0), ...segs.map(s => Number(s.scroll || 0)));
            const clicksNum = Number(r.clicks || 0);

            // PC Specs formatting
            const specsParts = [
              r.screen ? String(r.screen).replace("x", "×") : "",
              r.cpu ? `${r.cpu} cores` : "",
              r.ram ? `~${r.ram} GB` : ""
            ].filter(Boolean).join(" | ");

            const touchLabel = Number(r.touch || 0) > 0
              ? `Touch (${r.touch} pts)`
              : "No Touch (Mouse)";

            // Device formatting
            const devLabel = r.device === "Desktop" ? "Desktop / PC" : (r.device || "Desktop / PC");

            // Segmented Flow Cards
            const segCardsHtml = segs.map(s => {
              const sec = Number(s.sec || 0);
              const mins = (sec / 60).toFixed(1);
              const sClicks = Number(s.clicks || 0);
              const clickHtml = sClicks > 0
                ? `<span class="vl-green">${sClicks} click${sClicks === 1 ? "" : "s"}</span>`
                : `<span class="vl-muted">0 clicks</span>`;
              const tStart = formatIstTimeOnly(s.startTs);
              const tEnd = formatIstTimeOnly(s.endTs);
              const timeRange = (tStart && tEnd && tStart !== tEnd)
                ? `(${tStart} → ${tEnd})`
                : (tStart ? `(${tStart})` : "");

              return `<div class="vl-seg-card">
                <span class="vl-seg-name">${escHtml(s.name)}:</span>
                <span class="vl-bold">${escHtml(formatDuration(sec))}</span>
                <span class="vl-muted">(${mins} min)</span> ·
                ${clickHtml} ·
                <span class="vl-bold">${Number(s.scroll || 0)}%</span>
                <span class="vl-muted">${escHtml(timeRange)}</span>
              </div>`;
            }).join("");

            // Column 10: Filters, Exports & Data
            const metaParts = [];
            const filtersArr = Array.isArray(r.filters) && r.filters.length
              ? r.filters
              : (segs.length ? [`View: ${segs[segs.length - 1].name}`] : []);
            if (filtersArr.length) {
              metaParts.push(`<div class="vl-meta-row"><span class="vl-tag vl-tag-filter">FILTERS</span>${escHtml(filtersArr.join(" | "))}</div>`);
            }
            if (Array.isArray(r.exports) && r.exports.length) {
              metaParts.push(`<div class="vl-meta-row"><span class="vl-tag vl-tag-export">EXPORTS</span>${escHtml(r.exports.join(", "))}</div>`);
            } else if (Array.isArray(r.actions) && r.actions.length) {
              // Backwards compatibility for earlier logs
              metaParts.push(`<div class="vl-meta-row"><span class="vl-tag vl-tag-filter">ACTIONS</span>${escHtml(r.actions.slice(-5).join(" | "))}</div>`);
            }
            if (r.snapshot) {
              metaParts.push(`<div class="vl-meta-row"><span class="vl-tag vl-tag-snap">ARCHIVE</span>${escHtml(r.snapshot)}</div>`);
            }
            if (r.unit && r.unit !== "ಲಕ್ಷ (L)") {
              metaParts.push(`<div class="vl-meta-row"><span class="vl-tag vl-tag-unit">UNIT</span>${escHtml(r.unit)}</div>`);
            }
            metaParts.push(`<div class="vl-data-src">${escHtml(r.dataSource || "Firebase Live Cloud Snapshot ✓")}</div>`);

            return `<tr>
              <td class="vl-col-num">${idx + 1}</td>
              <td class="vl-col-dt">
                <div class="vl-bold">${escHtml(formatIstDateTime(r.startedAt))}${isLive ? '<span class="vl-live-dot">LIVE</span>' : ""}</div>
                <div class="vl-muted">Last: ${escHtml(formatIstDateTime(r.lastActive))}</div>
              </td>
              <td class="vl-col-vid">
                <span class="vl-bold">${escHtml(r.visitorId || "—")}</span>${r.visitNum ? ` <span class="vl-muted">(#${r.visitNum})</span>` : ""}
              </td>
              <td class="vl-col-ip">
                <div class="vl-bold">${escHtml(r.ip || "Unknown")}</div>
                <div class="vl-muted">${escHtml(r.location || "-")}</div>
              </td>
              <td class="vl-col-isp">${escHtml(formatIspCell(r))}</td>
              <td class="vl-col-dev">
                <div><span class="vl-bold">${escHtml(devLabel)}</span> · ${escHtml(r.browser || "Unknown")}</div>
                <div>${escHtml(r.os || "Unknown OS")}</div>
                <div class="vl-touch">${escHtml(touchLabel)}</div>
              </td>
              <td class="vl-col-specs">
                <div>${escHtml(specsParts || "-")}</div>
                ${r.gpu ? `<div class="vl-muted" style="margin-top:2px;word-break:break-word;">${escHtml(r.gpu)}</div>` : ""}
              </td>
              <td class="vl-col-time">
                <div class="vl-bold">${escHtml(formatDuration(r.activeSec))}</div>
                <div class="${clicksNum > 0 ? "vl-green" : "vl-muted"}">${clicksNum > 0 ? `Active (${clicksNum} click${clicksNum === 1 ? "" : "s"})` : "Passive (0 clicks)"}</div>
              </td>
              <td class="vl-col-flow">
                <div class="vl-flow-head">
                  Max Scroll: <span class="vl-blue">${maxScroll}%</span> · Flow: ${escHtml(flowNames)}
                </div>
                ${segCardsHtml}
              </td>
              <td class="vl-col-meta">${metaParts.join("")}</td>
            </tr>`;
          }).join("");

      root.innerHTML = `
        <div class="vl-page-overlay" role="dialog" aria-modal="true" aria-label="Website Visitor Logs">
          <div class="vl-topbar">
            <div>
              <h1>Website Visitor Logs (Private Admin View)</h1>
              <div class="vl-topbar-sub">Total Visits: ${totalVisits} | Unique Devices: ${uniqueDevices} | Unique IPs: ${uniqueIps}</div>
            </div>
            <div class="vl-topbar-btns">
              <button type="button" id="vlBtnRefresh" class="vl-btn vl-btn-blue">&#8635; Refresh</button>
              <button type="button" id="vlBtnExcel" class="vl-btn vl-btn-green">Download Excel</button>
              <button type="button" id="vlBtnClear" class="vl-btn vl-btn-red">Clear Logs</button>
              <button type="button" id="vlBtnBack" class="vl-btn vl-btn-dark">&#10005; Back to Dashboard</button>
            </div>
          </div>

          <div class="vl-table-card">
            <div class="vl-table-scroll">
              <table class="vl-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Date &amp; Time (IST)</th>
                    <th>Visitor ID</th>
                    <th>IP &amp; Location</th>
                    <th>ISP / Network</th>
                    <th>Device, OS &amp; Browser</th>
                    <th>PC Specs</th>
                    <th>Total Time &amp; Clicks</th>
                    <th>Pages, Scroll &amp; Flow</th>
                    <th>Filters, Exports &amp; Data</th>
                  </tr>
                </thead>
                <tbody>${rowsHtml}</tbody>
              </table>
            </div>
          </div>
        </div>
      `;

      document.getElementById("vlBtnBack")?.addEventListener("click", closeLogsAndCleanUrl);
      document.getElementById("vlBtnRefresh")?.addEventListener("click", () => {
        const btn = document.getElementById("vlBtnRefresh");
        if (btn) { btn.disabled = true; btn.textContent = "Refreshing..."; }
        fetchAndShowLogs(currentPass);
      });
      document.getElementById("vlBtnExcel")?.addEventListener("click", downloadExcelLogs);

      document.getElementById("vlBtnClear")?.addEventListener("click", async () => {
        if (!confirm("Permanently delete ALL visitor logs from Firebase?")) return;
        const btn = document.getElementById("vlBtnClear");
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
          renderLogsView();
        } catch (err) {
          alert("Could not clear logs: " + err.message);
          if (btn) { btn.disabled = false; btn.textContent = "Clear Logs"; }
        }
      });
    }

    const saved = sessionStorage.getItem(PASS_STORE_KEY);
    if (saved) fetchAndShowLogs(saved);
    else renderPasswordPrompt("");
  }

  // ================= BOOT =================
  if (IS_LOGS_MODE) {
    openLogsViewer();
  } else {
    startSilentTracker();
  }
})();
