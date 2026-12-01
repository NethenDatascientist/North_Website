// ================= CONFIGURATION =================
const FIREBASE_DB_URL = "https://mi-north-zone-abstract-default-rtdb.asia-southeast1.firebasedatabase.app";
const APPS_SCRIPT_SYNC_URL = "https://script.google.com/macros/s/AKfycbxXFNVK7F_m429Qamo9d2LK_7fQtok44pP6mrphWPwIfOR0UGgx30I-0XFOnk0wVYBV/exec";
const FIREBASE_PATH   = "/north_zone.json";
const NAMES_PATH      = "/north_zone_names.json";
const CACHE_KEY       = "mi_north_zone_cache_v3";

// Compact array indices (16-field format from updated Code.gs)
const IX = {
  DIV: 0, DIST: 1, TALUK: 2, CONST: 3, LEKKA: 4,
  SF: 5, EST: 6, GO_DATE: 7, CONT: 8, REV: 9, WO_DATE: 10,
  DUE_DATE: 11, MAR26: 12, EXP2627: 13, PEND_BILL: 14, STATUS: 15
};

// App State
let ALL_WORKS = [];
let WORK_NAMES = null;
let WORK_INDEX_MAP = new WeakMap();
let GRANTS = {};
let LAST_VISIBLE_COLS = [];
let LAST_EXPORT_ROW_TYPES = [];
let OVERDUE_TOGGLE = false;
let VIEW_MODE = "division"; // 'division' | 'mathakshethra' | 'taluk'
let MODAL_WORKS = [];
let COMPLETE_PAGE = 1;
let COMPLETE_PAGE_SIZE = 100;
let COMPLETE_SEARCH = "";
const HIDDEN_COLS = new Set(); // Stores column keys hidden via header × button

// DOM References
const el = id => document.getElementById(id);
const filters = {
  sf: el("fSF"),
  dist: el("fDist"),
  taluk: el("fTaluk"),
  consti: el("fConst"),
  overdueRange: el("fOverdueRange"),
  goRange: el("fGoRange"),
  woYear: el("fWoYear")
};

const MULTI_SELECTED = {
  status: new Set(),
  lekka: new Set(),
  div: new Set()
};

const MULTI_WRAPPER_IDS = {
  status: "msStatus",
  lekka: "msLekka",
  div: "msDiv"
};

const STATUS_OPTIONS = ["CP", "CF", "P", "TBS", "TP", "ETS", "OTH", "CBW"];
const estMinEl = el("fEstMin");
const estMaxEl = el("fEstMax");

// ================= UTILITIES =================
const fmt = n => Number(n || 0).toFixed(2);
const fmtInt = n => Number(n || 0).toLocaleString("en-IN");

function cleanStr(s) {
  return String(s || "").replace(/[\u200B-\u200D\uFEFF]/g, "").trim();
}

function fmtDisplayDate(iso) {
  if (!iso) return "-";
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : String(iso);
}
function parseIsoDate(s) {
  if (!s) return null;
  const d = new Date(String(s).slice(0, 10) + "T00:00:00");
  return isNaN(d.getTime()) ? null : d;
}

function yearsBetween(dateObj, now) {
  return (now - dateObj) / (365.25 * 24 * 60 * 60 * 1000);
}

// Financial Year: Apr 1 to Mar 31 -> e.g. "2025-2026"
function getFinancialYear(isoDateStr) {
  const d = parseIsoDate(isoDateStr);
  if (!d) return "";
  const y = d.getFullYear();
  const m = d.getMonth() + 1;
  return m >= 4 ? `${y}-${y + 1}` : `${y - 1}-${y}`;
}

function isWorkOverdue(w, today) {
  const st = w[IX.STATUS];
  if (st === "CP" || st === "CF") return false;
  const due = parseIsoDate(w[IX.DUE_DATE]);
  return due !== null && due < today;
}

// Resolve ABSTRACT_N grant amount & Combined SCP / TSP label
function getGrantMeta(div, lekka) {
  const divGrants = GRANTS[div] || {};
  const u = (lekka || "").toUpperCase().trim();

  if (u.startsWith("SCP")) {
    return { key: "SCP", combined: true, combinedTag: "(Combined SCP)", value: Number(divGrants["SCP"] || 0) };
  }
  if (u.startsWith("TSP")) {
    return { key: "TSP", combined: true, combinedTag: "(Combined TSP)", value: Number(divGrants["TSP"] || 0) };
  }
  if (u === "KHARLAND" || u === "PV KHARLAND") {
    const val = divGrants["KHARLAND"] ?? divGrants["PV KHARLAND"] ?? 0;
    return { key: "KHARLAND", combined: false, combinedTag: "", value: Number(val) };
  }
  return { key: u, combined: false, combinedTag: "", value: Number(divGrants[u] || 0) };
}

// ================= COLUMN DEFINITIONS (FOR HIDE / UNHIDE & EXPORT) =================
function getAllColumnsForMode() {
  if (VIEW_MODE === "complete") {
    return [
      { key: "sl",         label: "ಕ್ರ.ಸಂ", cls: "col-sl", wch: 7 },
      { key: "div",        label: "ವಿಭಾಗ", cls: "col-div", wch: 14 },
      { key: "dist",       label: "ಜಿಲ್ಲೆ", cls: "col-wrap", wch: 15 },
      { key: "taluk",      label: "ತಾಲ್ಲೂಕು", cls: "col-wrap", wch: 16 },
      { key: "const",      label: "ಮತಕ್ಷೇತ್ರ", cls: "col-wrap", wch: 16 },
      { key: "lekka",      label: "ಲೆಕ್ಕ ಶೀರ್ಷಿಕೆ", cls: "col-wrap", wch: 15 },
      { key: "workName",   label: "ಕಾಮಗಾರಿ ಹೆಸರು", cls: "col-workname", wch: 46 },
      { key: "sf",         label: "S / F", cls: "col-st", wch: 7 },
      { key: "est",        label: "ಮೂಲ ಅಂದಾಜು ಮೊತ್ತ (ರೂ.ಲಕ್ಷಗಳಲ್ಲಿ)", cls: "", wch: 15 },
      { key: "ayacut",     label: "ಅಚ್ಚುಕಟ್ಟು (ಸೃಷ್ಟಿಸಿದ/ಸ್ಥಿರೀಕರಿಸಿದ) (ಹೆಕ್ಟೇರ್ ಗಳಲ್ಲಿ)", cls: "", wch: 14 },
      { key: "goNo",       label: "ಅನುಮೋದಿತ ಸರ್ಕಾರದ ಆದೇಶ ಸಂಖ್ಯೆ", cls: "col-wrap", wch: 22 },
      { key: "goDate",     label: "ಸರ್ಕಾರದ ಆದೇಶ ದಿನಾಂಕ", cls: "", wch: 13 },
      { key: "tsNo",       label: "ತಾಂತ್ರಿಕ ಮಂಜೂರಾತಿ ಸಂಖ್ಯೆ", cls: "col-wrap", wch: 20 },
      { key: "tsDate",     label: "ತಾಂತ್ರಿಕ ಮಂಜೂರಾತಿ ದಿನಾಂಕ", cls: "", wch: 13 },
      { key: "cont",       label: "ಗುತ್ತಿಗೆ ಮೊತ್ತ (ಜಿ.ಎಸ್.ಟಿ ಸೇರಿದಂತೆ)", cls: "", wch: 14 },
      { key: "contractor", label: "ಗುತ್ತಿಗೆದಾರರ ಹೆಸರು", cls: "col-stage", wch: 24 },
      { key: "rev",        label: "ಪರಿಷ್ಕೃತ ಅಂದಾಜು ಮೊತ್ತ (ಜಿ.ಎಸ್.ಟಿ ಸೇರಿದಂತೆ)", cls: "", wch: 15 },
      { key: "period",     label: "ಯೋಜನೆಗೆ ನಿಗಧಿಪಡಿಸಿದ ಕಾಲಾವಧಿ (ತಿಂಗಳು)", cls: "", wch: 12 },
      { key: "woDate",     label: "ಕಾರ್ಯಾದೇಶ ನೀಡಿದ ದಿನಾಂಕ", cls: "", wch: 13 },
      { key: "startDate",  label: "ಕಾಮಗಾರಿ ಪ್ರಾರಂಭಿಸಿದ ದಿನಾಂಕ", cls: "", wch: 13 },
      { key: "dueDate",    label: "ಕಾಮಗಾರಿ ಮುಕ್ತಾಯಗೊಳಿಸಬೇಕಾದ ದಿನಾಂಕ", cls: "", wch: 13 },
      { key: "compDate",   label: "ಮುಕ್ತಾಯವಾದ ದಿನಾಂಕ", cls: "", wch: 13 },
      { key: "mar26",      label: "ಮಾರ್ಚ್ 2026 ವರೆಗಿನ ವೆಚ್ಚ", cls: "", wch: 14 },
      { key: "exp2627",    label: "2026-27ನೇ ಸಾಲಿನ ವೆಚ್ಚ", cls: "", wch: 14 },
      { key: "totExp",     label: "ಒಟ್ಟಾರೆ ವೆಚ್ಚ", cls: "", wch: 14 },
      { key: "pendBill",   label: "ಬಾಕಿ ಬಿಲ್ಲಿನ ಮೊತ್ತ", cls: "", wch: 14 },
      { key: "bal",        label: "ಕಾಮಗಾರಿಯನ್ನು ಪೂರ್ಣಗೊಳಿಸಲು ಬೇಕಾಗುವ ಬಾಕಿ ಮೊತ್ತ", cls: "", wch: 16 },
      { key: "status",     label: "CP/CF/P/TBS/TP/ETS", cls: "col-st", wch: 11 },
      { key: "stage",      label: "ಕಾಮಗಾರಿ ಪ್ರಸ್ತುತ ಹಂತ", cls: "col-stage", wch: 28 },
      { key: "cc",         label: "Completion Certificate", cls: "", wch: 12 },
      { key: "appYear",    label: "ಅನುಮೋದನೆಯಾದ ವರ್ಷ", cls: "", wch: 12 }
    ];
  }

  const midCols = VIEW_MODE === "jille"
    ? [{ key: "dist", label: "ಜಿಲ್ಲೆ", cls: "col-wrap", isText: true, wch: 22 }]
    : VIEW_MODE === "mathakshethra"
      ? [{ key: "const", label: "ಮತಕ್ಷೇತ್ರ", cls: "col-wrap", isText: true, wch: 22 }]
      : VIEW_MODE === "taluk"
        ? [
            { key: "const", label: "ಮತಕ್ಷೇತ್ರ", cls: "col-wrap", isText: true, wch: 22 },
            { key: "taluk", label: "ತಾಲ್ಲೂಕು", cls: "col-wrap", isText: true, wch: 22 }
          ]
        : [];

  return [
    { key: "sl",       label: "ಕ್ರ.ಸಂ", cls: "col-sl", isText: true, wch: 7 },
    { key: "div",      label: "ವಲಯ / ವಿಭಾಗ", cls: "col-div", isText: true, wch: 16 },
    ...midCols,
    { key: "lekka",    label: "ಲೆಕ್ಕ ಶೀರ್ಷಿಕೆ", cls: "col-wrap", isText: true, wch: 22 },
    { key: "sCnt",     label: "ಮುಂದುವರೆದ ಕಾಮಗಾರಿಗಳ ಸಂಖ್ಯೆ", cls: "", wch: 13 },
    { key: "sEst",     label: "ಮುಂದುವರೆದ ಕಾಮಗಾರಿಗಳ ಅಂದಾಜು ಮೊತ್ತ", cls: "", wch: 15 },
    { key: "fCnt",     label: "ಹೊಸ ಕಾಮಗಾರಿಗಳ ಸಂಖ್ಯೆ", cls: "", wch: 11 },
    { key: "fEst",     label: "ಹೊಸ ಕಾಮಗಾರಿಗಳ ಅಂದಾಜು ಮೊತ್ತ", cls: "", wch: 14 },
    { key: "totCnt",   label: "ಒಟ್ಟು ಕಾಮಗಾರಿಗಳ ಸಂಖ್ಯೆ", cls: "", wch: 12 },
    { key: "totEst",   label: "ಒಟ್ಟು ಅಂದಾಜು ಮೊತ್ತ", cls: "", wch: 15 },
    { key: "cont",     label: "ಗುತ್ತಿಗೆ ಮೊತ್ತ (ಜಿ.ಎಸ್.ಟಿ ಸೇರಿದಂತೆ)", cls: "", wch: 15 },
    { key: "rev",      label: "ಪರಿಷ್ಕೃತ ಅಂದಾಜು ಮೊತ್ತ (ಜಿ.ಎಸ್.ಟಿ ಸೇರಿದಂತೆ)", cls: "", wch: 16 },
    { key: "grant",    label: "2026-27ನೇ ಸಾಲಿಗೆ ಹಂಚಿಕೆಯಾದ ಅನುದಾನ", cls: "col-grant", wch: 20 },
    { key: "mar26",    label: "ಮಾರ್ಚ್ 2026 ವರೆಗಿನ ವೆಚ್ಚ", cls: "", wch: 14 },
    { key: "exp2627",  label: "2026-27ನೇ ಸಾಲಿನ ವೆಚ್ಚ", cls: "", wch: 14 },
    { key: "totExp",   label: "ಒಟ್ಟಾರೆ ವೆಚ್ಚ", cls: "", wch: 14 },
    { key: "pendBill", label: "ಬಾಕಿ ಬಿಲ್ಲಿನ ಮೊತ್ತ", cls: "", wch: 14 },
    { key: "bal",      label: "ಕಾಮಗಾರಿಯನ್ನು ಪೂರ್ಣಗೊಳಿಸಲು ಬೇಕಾಗುವ ಬಾಕಿ ಮೊತ್ತ", cls: "", wch: 16 },
    { key: "CP",       label: "CP",  cls: "col-st", wch: 7 },
    { key: "CF",       label: "CF",  cls: "col-st", wch: 7 },
    { key: "P",        label: "P",   cls: "col-st", wch: 7 },
    { key: "TBS",      label: "TBS", cls: "col-st", wch: 7 },
    { key: "TP",       label: "TP",  cls: "col-st", wch: 7 },
    { key: "ETS",      label: "ETS", cls: "col-st", wch: 7 },
    { key: "OTH",      label: "OTH", cls: "col-st", wch: 7 },
    { key: "CBW",      label: "CBW", cls: "col-st", wch: 7 }
  ];
}
function getVisibleColumns() {
  return getAllColumnsForMode().filter(c => !HIDDEN_COLS.has(c.key));
}

function renderHiddenColsBar() {
  const bar = el("hiddenColsBar");
  const list = el("hiddenColsList");
  if (!bar || !list) return;

  const allCols = getAllColumnsForMode();
  const hiddenInMode = allCols.filter(c => HIDDEN_COLS.has(c.key));

  if (!hiddenInMode.length) {
    bar.classList.add("hidden");
    list.innerHTML = "";
    return;
  }

  bar.classList.remove("hidden");
  list.innerHTML = "";
  hiddenInMode.forEach(col => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "unhide-chip";
    chip.title = "Click to unhide column";
    chip.innerHTML = `+ ${col.label}`;
    chip.addEventListener("click", () => {
      HIDDEN_COLS.delete(col.key);
      renderDashboard();
    });
    list.appendChild(chip);
  });
}

function syncStickyLeftOffsets() {
  const table = el("abstractTable");
  if (!table) return;

  // Clear any previous sticky classes/offsets first
  table.querySelectorAll(".sticky-col").forEach(cell => {
    cell.classList.remove("sticky-col", "sticky-col-edge");
    cell.style.left = "";
  });

  const stickyKeys = new Set(["sl", "div", "dist", "const", "taluk", "lekka"]);
  const visible = LAST_VISIBLE_COLS;
  const stickyIndices = [];
  for (let i = 0; i < visible.length && stickyIndices.length < 3; i++) {
    if (stickyKeys.has(visible[i].key)) stickyIndices.push(i);
    else break;
  }
  if (!stickyIndices.length) return;

  const headCells = table.querySelectorAll("thead tr:first-child th");
  let offset = 0;
  const offsets = {};
  stickyIndices.forEach(colIdx => {
    offsets[colIdx] = offset;
    if (headCells[colIdx]) {
      offset += headCells[colIdx].offsetWidth;
    }
  });

  const lastStickyIdx = stickyIndices[stickyIndices.length - 1];
  table.querySelectorAll("tr").forEach(tr => {
    const cells = tr.children;
    stickyIndices.forEach(colIdx => {
      const cell = cells[colIdx];
      if (!cell) return;
      cell.classList.add("sticky-col");
      cell.style.left = offsets[colIdx] + "px";
      if (colIdx === lastStickyIdx) cell.classList.add("sticky-col-edge");
    });
  });
}

// ================= DATA NORMALIZATION & FETCH =================
function applyLoadedData(data) {
  const rawWorks = Array.isArray(data.works) ? data.works : [];
  WORK_INDEX_MAP = new WeakMap();

  if (rawWorks.length > 0 && rawWorks[0].length >= 17) {
    const extractedNames = [];
    ALL_WORKS = rawWorks.map((r, idx) => {
      extractedNames.push(cleanStr(r[5]));
      const row = [
        cleanStr(r[0]), cleanStr(r[1]), cleanStr(r[2]), cleanStr(r[3]),
        cleanStr(r[4]).toUpperCase(),
        cleanStr(r[6]).toUpperCase() || "S",
        Number(r[7] || 0), r[8] || "", Number(r[9] || 0), Number(r[10] || 0),
        r[11] || "", r[12] || "", Number(r[13] || 0), Number(r[14] || 0),
        Number(r[15] || 0), cleanStr(r[16]).toUpperCase()
      ];
      WORK_INDEX_MAP.set(row, idx);
      return row;
    });
    WORK_NAMES = extractedNames;
  } else {
    ALL_WORKS = rawWorks.map((r, idx) => {
      const row = [
        cleanStr(r[0]), cleanStr(r[1]), cleanStr(r[2]), cleanStr(r[3]),
        cleanStr(r[4]).toUpperCase(),
        cleanStr(r[5]).toUpperCase() || "S",
        Number(r[6] || 0), r[7] || "", Number(r[8] || 0), Number(r[9] || 0),
        r[10] || "", r[11] || "", Number(r[12] || 0), Number(r[13] || 0),
        Number(r[14] || 0), cleanStr(r[15]).toUpperCase()
      ];
      WORK_INDEX_MAP.set(row, idx);
      return row;
    });
    WORK_NAMES = null;
  }

  GRANTS = data.grants || {};
  const updated = data.updatedAt ? new Date(data.updatedAt).toLocaleString("en-IN") : "Live";
  if (el("syncTime")) {
    el("syncTime").textContent = `Synced: ${updated} (${fmtInt(ALL_WORKS.length)} works)`;
  }

  populateBaseDropdowns();
  updateDependentDropdowns();
  renderDashboard();
}

async function loadData(forceSpinner = false) {
  if (forceSpinner) {
    localStorage.removeItem(CACHE_KEY);
    WORK_NAMES = null;
    if (el("syncTime")) el("syncTime").textContent = "Refreshing...";
    el("loadingOverlay")?.classList.remove("hidden");
  } else {
    const cachedRaw = localStorage.getItem(CACHE_KEY);
    if (cachedRaw) {
      try {
        applyLoadedData(JSON.parse(cachedRaw));
        el("loadingOverlay")?.classList.add("hidden");
      } catch (e) {}
    } else {
      el("loadingOverlay")?.classList.remove("hidden");
    }
  }

  try {
    const cacheBuster = `?t=${Date.now()}`;
    const url = `${FIREBASE_DB_URL.replace(/\/$/, "")}${FIREBASE_PATH}${cacheBuster}`;
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();

    if (!data || !Array.isArray(data.works)) {
      throw new Error("No works found in Firebase. Run syncToFirebase() in Apps Script.");
    }

    try { localStorage.setItem(CACHE_KEY, JSON.stringify(data)); } catch (e) {}
    applyLoadedData(data);
  } catch (err) {
    console.error(err);
    if (el("syncTime")) el("syncTime").textContent = "Refresh Failed — Retry";
    if (!ALL_WORKS.length && el("abstractBody")) {
      el("abstractBody").innerHTML = `<tr><td colspan="27" style="padding:24px;color:#dc2626;">Error loading data: ${err.message}</td></tr>`;
    }
  } finally {
    el("loadingOverlay")?.classList.add("hidden");
  }
}

// ================= DROPDOWNS =================
function fillSelect(selectEl, values, keepValue = true) {
  if (!selectEl) return;
  const prev = keepValue ? selectEl.value : "ALL";
  selectEl.innerHTML = '<option value="ALL">ALL</option>';
  values.forEach(v => {
    const opt = document.createElement("option");
    opt.value = v;
    opt.textContent = v;
    selectEl.appendChild(opt);
  });
  selectEl.value = values.includes(prev) ? prev : "ALL";
}

function syncMultiSelectUI(key) {
  const wrap = el(MULTI_WRAPPER_IDS[key]);
  if (!wrap) return;
  const trigger = wrap.querySelector(".ms-trigger");
  const set = MULTI_SELECTED[key];
  const allCb = wrap.querySelector('input[data-all="true"]');
  if (allCb) allCb.checked = set.size === 0;

  wrap.querySelectorAll('input[type="checkbox"]:not([data-all="true"])').forEach(cb => {
    cb.checked = set.has(cb.value);
  });

  if (trigger) {
    if (set.size === 0) {
      trigger.textContent = "ALL";
      trigger.classList.remove("active-filter");
    } else {
      const arr = [...set];
      trigger.textContent = arr.length <= 2 ? arr.join(", ") : `${arr.slice(0, 2).join(", ")} +${arr.length - 2}`;
      trigger.classList.add("active-filter");
    }
  }
}

function populateMultiSelect(key, values) {
  const wrap = el(MULTI_WRAPPER_IDS[key]);
  if (!wrap) return;
  const menu = wrap.querySelector(".ms-menu");
  if (!menu) return;

  const validSet = new Set(values);
  [...MULTI_SELECTED[key]].forEach(v => {
    if (!validSet.has(v)) MULTI_SELECTED[key].delete(v);
  });

  menu.innerHTML = "";

  const allLabel = document.createElement("label");
  allLabel.className = "ms-option ms-option-all";
  const allCb = document.createElement("input");
  allCb.type = "checkbox";
  allCb.dataset.all = "true";
  allCb.checked = MULTI_SELECTED[key].size === 0;
  allCb.addEventListener("change", () => {
    MULTI_SELECTED[key].clear();
    syncMultiSelectUI(key);
    if (key === "div") updateDependentDropdowns();
    renderDashboard();
  });
  allLabel.appendChild(allCb);
  allLabel.appendChild(document.createTextNode("ALL"));
  menu.appendChild(allLabel);

  values.forEach(val => {
    const lbl = document.createElement("label");
    lbl.className = "ms-option";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.value = val;
    cb.checked = MULTI_SELECTED[key].has(val);
    cb.addEventListener("change", () => {
      if (cb.checked) MULTI_SELECTED[key].add(val);
      else MULTI_SELECTED[key].delete(val);
      syncMultiSelectUI(key);
      if (key === "div") updateDependentDropdowns();
      renderDashboard();
    });
    lbl.appendChild(cb);
    lbl.appendChild(document.createTextNode(val));
    menu.appendChild(lbl);
  });

  syncMultiSelectUI(key);
}

function populateBaseDropdowns() {
  const divs = [...new Set(ALL_WORKS.map(w => w[IX.DIV]).filter(Boolean))].sort();
  const lekkas = [...new Set(ALL_WORKS.map(w => w[IX.LEKKA]).filter(Boolean))].sort();
  populateMultiSelect("status", STATUS_OPTIONS);
  populateMultiSelect("lekka", lekkas);
  populateMultiSelect("div", divs);

  const goFYs = [...new Set(ALL_WORKS.map(w => getFinancialYear(w[IX.GO_DATE])).filter(Boolean))].sort().reverse();
  const woFYs = [...new Set(ALL_WORKS.map(w => getFinancialYear(w[IX.WO_DATE])).filter(Boolean))].sort().reverse();

  fillSelect(filters.goRange, goFYs);

  if (filters.woYear) {
    const prevWo = filters.woYear.value;
    filters.woYear.innerHTML = `
      <option value="ALL">ALL</option>
      <option value="ISSUED">Issued (Any Date)</option>
      <option value="BLANK">Not Issued (Blank)</option>
    `;
    woFYs.forEach(fy => {
      const o = document.createElement("option");
      o.value = fy;
      o.textContent = fy;
      filters.woYear.appendChild(o);
    });
    filters.woYear.value = ["ALL", "ISSUED", "BLANK", ...woFYs].includes(prevWo) ? prevWo : "ALL";
  }
}

function updateDependentDropdowns() {
  const byDiv = MULTI_SELECTED.div.size === 0
    ? ALL_WORKS
    : ALL_WORKS.filter(w => MULTI_SELECTED.div.has(w[IX.DIV]));
  const dists = [...new Set(byDiv.map(w => w[IX.DIST]).filter(Boolean))].sort();
  fillSelect(filters.dist, dists);

  const distVal = filters.dist?.value || "ALL";
  const byDist = distVal === "ALL" ? byDiv : byDiv.filter(w => w[IX.DIST] === distVal);
  const taluks = [...new Set(byDist.map(w => w[IX.TALUK]).filter(Boolean))].sort();
  fillSelect(filters.taluk, taluks);

  const talukVal = filters.taluk?.value || "ALL";
  const byTaluk = talukVal === "ALL" ? byDist : byDist.filter(w => w[IX.TALUK] === talukVal);
  const constis = [...new Set(byTaluk.map(w => w[IX.CONST]).filter(Boolean))].sort();
  fillSelect(filters.consti, constis);
}

// ================= FILTERING ENGINE =================
function getFilteredWorks() {
  const today = new Date();
  const fSF = filters.sf?.value || "ALL";
  const fDs = filters.dist?.value || "ALL";
  const fTl = filters.taluk?.value || "ALL";
  const fCn = filters.consti?.value || "ALL";
  const parseBound = (raw, defaultOp) => {
    const m = String(raw || "").trim().match(/^(>=|<=|>|<)?\s*(\d+(?:\.\d+)?)$/);
    if (!m) return null;
    return { op: m[1] || defaultOp, val: parseFloat(m[2]) };
  };
  const minBound = parseBound(estMinEl?.value, ">=");
  const maxBound = parseBound(estMaxEl?.value, "<");
  const fOv = filters.overdueRange?.value || "ALL";
  const fGo = filters.goRange?.value || "ALL";
  const fWo = filters.woYear?.value || "ALL";

  return ALL_WORKS.filter(w => {
    if (fSF !== "ALL" && w[IX.SF] !== fSF) return false;
    if (MULTI_SELECTED.status.size > 0 && !MULTI_SELECTED.status.has(w[IX.STATUS])) return false;
    if (MULTI_SELECTED.lekka.size > 0 && !MULTI_SELECTED.lekka.has(w[IX.LEKKA])) return false;
    if (MULTI_SELECTED.div.size > 0 && !MULTI_SELECTED.div.has(w[IX.DIV])) return false;
    if (fDs !== "ALL" && w[IX.DIST] !== fDs) return false;
    if (fTl !== "ALL" && w[IX.TALUK] !== fTl) return false;
    if (fCn !== "ALL" && w[IX.CONST] !== fCn) return false;

    if (minBound || maxBound) {
      const est = Number(w[IX.EST] || 0);
      const checkBound = b => {
        if (b.op === ">=") return est >= b.val;
        if (b.op === ">")  return est > b.val;
        if (b.op === "<=") return est <= b.val;
        if (b.op === "<")  return est < b.val;
        return true;
      };
      if (minBound && !checkBound(minBound)) return false;
      if (maxBound && !checkBound(maxBound)) return false;
    }

    if (OVERDUE_TOGGLE || fOv !== "ALL") {
      if (!isWorkOverdue(w, today)) return false;
      if (fOv !== "ALL" && fOv !== "OVERDUE_ANY") {
        const yrs = yearsBetween(parseIsoDate(w[IX.DUE_DATE]), today);
        if (fOv === "0-1" && !(yrs < 1)) return false;
        if (fOv === "1-2" && !(yrs >= 1 && yrs < 2)) return false;
        if (fOv === "2-3" && !(yrs >= 2 && yrs < 3)) return false;
        if (fOv === "3-5" && !(yrs >= 3 && yrs < 5)) return false;
        if (fOv === "5+"  && !(yrs >= 5)) return false;
      }
    }

    if (fGo !== "ALL" && getFinancialYear(w[IX.GO_DATE]) !== fGo) return false;

    if (fWo !== "ALL") {
      const woStr = w[IX.WO_DATE] || "";
      if (fWo === "ISSUED" && !woStr) return false;
      if (fWo === "BLANK" && woStr) return false;
      if (fWo !== "ISSUED" && fWo !== "BLANK" && getFinancialYear(woStr) !== fWo) return false;
    }

    return true;
  });
}

// ================= AGGREGATION HELPERS =================
function emptyBucket() {
  return {
    sCnt: 0, sEst: 0, fCnt: 0, fEst: 0,
    totCnt: 0, totEst: 0, cont: 0, rev: 0,
    grant: 0, mar26: 0, exp2627: 0, totExp: 0, pendBill: 0, bal: 0,
    CP: 0, CF: 0, P: 0, TBS: 0, TP: 0, ETS: 0, OTH: 0, CBW: 0
  };
}

function addWorkToBucket(b, w) {
  const est = Number(w[IX.EST] || 0);
  if (w[IX.SF] === "F") {
    b.fCnt++;
    b.fEst += est;
  } else {
    b.sCnt++;
    b.sEst += est;
  }

  b.totCnt++;
  b.totEst += est;
  b.cont += Number(w[IX.CONT] || 0);
  b.rev += Number(w[IX.REV] || 0);
  b.mar26 += Number(w[IX.MAR26] || 0);
  b.exp2627 += Number(w[IX.EXP2627] || 0);
  b.pendBill += Number(w[IX.PEND_BILL] || 0);

  const st = w[IX.STATUS];
  if (Object.prototype.hasOwnProperty.call(b, st)) b[st]++;
}

function finalizeBucket(b) {
  b.totExp = b.mar26 + b.exp2627;
  b.bal = b.rev - b.totExp;
}

function addBucket(target, src, grantToAdd) {
  target.sCnt += src.sCnt;
  target.sEst += src.sEst;
  target.fCnt += src.fCnt;
  target.fEst += src.fEst;
  target.totCnt += src.totCnt;
  target.totEst += src.totEst;
  target.cont += src.cont;
  target.rev += src.rev;
  target.grant += grantToAdd;
  target.mar26 += src.mar26;
  target.exp2627 += src.exp2627;
  target.totExp += src.totExp;
  target.pendBill += src.pendBill;
  target.bal += src.bal;
  ["CP", "CF", "P", "TBS", "TP", "ETS", "OTH", "CBW"].forEach(k => {
    target[k] += src[k];
  });
}

function updateFilterHighlights() {
  const activeTags = [];
  ["status", "lekka", "div"].forEach(k => {
    if (MULTI_SELECTED[k].size > 0) {
      activeTags.push([...MULTI_SELECTED[k]].join(", "));
    }
  });

  const minTxt = (estMinEl?.value || "").trim();
  const maxTxt = (estMaxEl?.value || "").trim();
  estMinEl?.classList.toggle("active-filter", !!minTxt);
  estMaxEl?.classList.toggle("active-filter", !!maxTxt);
  if (minTxt || maxTxt) {
    const leftLbl = minTxt ? (/^[<>]/.test(minTxt) ? minTxt : `>=${minTxt}`) : "";
    const rightLbl = maxTxt ? (/^[<>]/.test(maxTxt) ? maxTxt : `<${maxTxt}`) : "";
    activeTags.push(`ಅಂದಾಜು: ${[leftLbl, rightLbl].filter(Boolean).join(" to ")} L`);
  }

  if (OVERDUE_TOGGLE) activeTags.unshift("Overdue Works");
  const label = activeTags.length ? activeTags.join(" • ") : "All Works";
  if (el("currentlyShowing")) el("currentlyShowing").textContent = label;
  if (el("printSubtitle")) {
    el("printSubtitle").textContent = `2026-27ನೇ ಸಾಲಿನ ಮುಂದುವರೆದ ಹಾಗೂ ಹೊಸ ಕಾಮಗಾರಿಗಳ ಪ್ರಗತಿ ವರದಿ — ${label}`;
  }
}

// ================= DYNAMIC ROW BUILDER (RESPECTS HIDDEN COLUMNS) =================
function buildRowHtml(visibleCols, rowObj) {
  return visibleCols.map(col => `<td class="${col.cls || ""}">${rowObj.html[col.key] ?? ""}</td>`).join("");
}

function buildRowExport(visibleCols, rowObj) {
  return visibleCols.map(col => rowObj.exp[col.key] ?? "");
}

function bucketToMaps(b, grantHtml, grantExp, extraTextHtml, extraTextExp) {
  return {
    html: {
      ...extraTextHtml,
      sCnt: b.sCnt, sEst: fmt(b.sEst), fCnt: b.fCnt, fEst: fmt(b.fEst),
      totCnt: b.totCnt, totEst: fmt(b.totEst), cont: fmt(b.cont), rev: fmt(b.rev),
      grant: grantHtml, mar26: fmt(b.mar26), exp2627: fmt(b.exp2627),
      totExp: fmt(b.totExp), pendBill: fmt(b.pendBill), bal: fmt(b.bal),
      CP: b.CP, CF: b.CF, P: b.P, TBS: b.TBS, TP: b.TP, ETS: b.ETS, OTH: b.OTH, CBW: b.CBW
    },
    exp: {
      ...extraTextExp,
      sCnt: b.sCnt, sEst: Number(fmt(b.sEst)), fCnt: b.fCnt, fEst: Number(fmt(b.fEst)),
      totCnt: b.totCnt, totEst: Number(fmt(b.totEst)), cont: Number(fmt(b.cont)), rev: Number(fmt(b.rev)),
      grant: grantExp, mar26: Number(fmt(b.mar26)), exp2627: Number(fmt(b.exp2627)),
      totExp: Number(fmt(b.totExp)), pendBill: Number(fmt(b.pendBill)), bal: Number(fmt(b.bal)),
      CP: b.CP, CF: b.CF, P: b.P, TBS: b.TBS, TP: b.TP, ETS: b.ETS, OTH: b.OTH, CBW: b.CBW
    }
  };
}

// Pick where subtotal label appears so it stays visible even if lekka column is hidden
function makeSummaryTextMap(visibleCols, divText, summaryLabel) {
  const keys = visibleCols.map(c => c.key);
  const map = { sl: "", div: divText, dist: "-", const: "-", taluk: "-", lekka: "" };

  if (keys.includes("lekka")) {
    map.lekka = summaryLabel;
  } else if (keys.includes("taluk")) {
    map.taluk = summaryLabel;
  } else if (keys.includes("const")) {
    map.const = summaryLabel;
  } else if (keys.includes("dist")) {
    map.dist = summaryLabel;
  } else if (keys.includes("div")) {
    map.div = summaryLabel;
  } else if (keys.includes("sl")) {
    map.sl = summaryLabel;
  }
  return map;
}

// ================= TABLE RENDERING =================
function buildTableHeader(visibleCols) {
  const thead = el("abstractHead");
  if (!thead) return;
  thead.innerHTML = "";

  const trHead = document.createElement("tr");
  visibleCols.forEach(col => {
    const th = document.createElement("th");
    th.className = col.cls || "";
    th.innerHTML = `<span>${col.label}</span>`;

    // Add × hide button (prevent hiding if only 1 column remains)
    if (visibleCols.length > 1) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "col-hide-btn no-print";
      btn.title = `Hide "${col.label}"`;
      btn.textContent = "×";
      btn.addEventListener("click", e => {
        e.stopPropagation();
        HIDDEN_COLS.add(col.key);
        renderDashboard();
      });
      th.appendChild(btn);
    }

    trHead.appendChild(th);
  });

  const trNums = document.createElement("tr");
  trNums.className = "num-row";
  visibleCols.forEach((_, idx) => {
    const th = document.createElement("th");
    th.textContent = idx + 1; // Sequential numbering of visible columns
    trNums.appendChild(th);
  });

  thead.appendChild(trHead);
  thead.appendChild(trNums);
}

function renderDashboard() {
  const visibleCols = getVisibleColumns();
  LAST_VISIBLE_COLS = visibleCols;

  renderHiddenColsBar();
  buildTableHeader(visibleCols);
  updateFilterHighlights();

  const filtered = getFilteredWorks();
  const tbody = el("abstractBody");
  const tfoot = el("abstractFoot");
  if (!tbody || !tfoot) return;

  tbody.innerHTML = "";
  tfoot.innerHTML = "";
  LAST_EXPORT_ROWS = [];
  LAST_EXPORT_ROW_TYPES = [];

  if (VIEW_MODE === "complete") {
    el("completeBar")?.classList.remove("hidden");
    renderCompleteDetails(filtered, visibleCols);
    return;
  }
  el("completeBar")?.classList.add("hidden");

  let totalDataRows = 0;
  const grand = emptyBucket();

  // 1. TOP ZONE SUMMARY BLOCK ("ಉತ್ತರ ವಲಯ") — shown in ALL 3 modes when >1 division
  const activeDivs = [...new Set(filtered.map(w => w[IX.DIV]))];
  if (activeDivs.length > 1) {
    const zoneMap = new Map();
    filtered.forEach(w => {
      const l = w[IX.LEKKA];
      if (!zoneMap.has(l)) zoneMap.set(l, { bucket: emptyBucket(), works: [] });
      addWorkToBucket(zoneMap.get(l).bucket, w);
      zoneMap.get(l).works.push(w);
    });

    const zoneTotal = emptyBucket();
    const countedZoneGrants = new Set();
    let zSl = 1;

    [...zoneMap.keys()].sort().forEach(lek => {
      const { bucket, works } = zoneMap.get(lek);
      finalizeBucket(bucket);

      let lekGrantSum = 0;
      let isCombined = false;
      let combinedTag = "";
      let gKey = lek;
      activeDivs.forEach(d => {
        const gm = getGrantMeta(d, lek);
        lekGrantSum += gm.value;
        isCombined = gm.combined;
        combinedTag = gm.combinedTag;
        gKey = gm.key;
      });

      let grantContrib = 0;
      if (!countedZoneGrants.has(gKey)) {
        countedZoneGrants.add(gKey);
        grantContrib = lekGrantSum;
      }
      addBucket(zoneTotal, bucket, grantContrib);

      const gHtml = isCombined
        ? `${fmt(lekGrantSum)}<span class="grant-combined">${combinedTag}</span>`
        : fmt(lekGrantSum);
      const gExp = isCombined
        ? `${fmt(lekGrantSum)} ${combinedTag}`
        : Number(fmt(lekGrantSum));

      const textMap = { sl: zSl, div: "ಉತ್ತರ ವಲಯ", dist: "-", const: "-", taluk: "-", lekka: lek };
      const rowObj = bucketToMaps(bucket, gHtml, gExp, textMap, textMap);

      const tr = document.createElement("tr");
      tr.className = "data-row";
      tr.innerHTML = buildRowHtml(visibleCols, rowObj);
      tr.addEventListener("click", () => openWorkModal(`ಉತ್ತರ ವಲಯ — ${lek} (${works.length} ಕಾಮಗಾರಿಗಳು)`, works));
      tbody.appendChild(tr);

      LAST_EXPORT_ROWS.push(buildRowExport(visibleCols, rowObj));
      LAST_EXPORT_ROW_TYPES.push("data");
      zSl++;
    });

    const zSumText = makeSummaryTextMap(visibleCols, "ಉತ್ತರ ವಲಯ", "👉 ಉತ್ತರ ವಲಯ ಒಟ್ಟು");
    const zSumObj = bucketToMaps(zoneTotal, fmt(zoneTotal.grant), Number(fmt(zoneTotal.grant)), zSumText, zSumText);
    const zSub = document.createElement("tr");
    zSub.className = "subtotal-row zone-subtotal";
    zSub.innerHTML = buildRowHtml(visibleCols, zSumObj);
    tbody.appendChild(zSub);

    LAST_EXPORT_ROWS.push(buildRowExport(visibleCols, zSumObj));
    LAST_EXPORT_ROW_TYPES.push("zoneSub");
  }

  // 2. GROUP BY DIVISION FIRST (so every Division stays together cleanly)
  const divMap = new Map();
  filtered.forEach(w => {
    const d = w[IX.DIV];
    if (!divMap.has(d)) divMap.set(d, []);
    divMap.get(d).push(w);
  });

  [...divMap.keys()].sort().forEach(div => {
    const divWorks = divMap.get(div);

    if (VIEW_MODE === "division") {
      // ----- DIVISION WISE MODE -----
      const lekMap = new Map();
      divWorks.forEach(w => {
        const l = w[IX.LEKKA];
        if (!lekMap.has(l)) lekMap.set(l, { bucket: emptyBucket(), works: [] });
        addWorkToBucket(lekMap.get(l).bucket, w);
        lekMap.get(l).works.push(w);
      });

      const divTotal = emptyBucket();
      const countedGrantKeys = new Set();
      let sl = 1;

      [...lekMap.keys()].sort().forEach(lek => {
        const { bucket, works } = lekMap.get(lek);
        finalizeBucket(bucket);

        const gm = getGrantMeta(div, lek);
        let grantContrib = 0;
        if (!countedGrantKeys.has(gm.key)) {
          countedGrantKeys.add(gm.key);
          grantContrib = gm.value;
        }
        addBucket(divTotal, bucket, grantContrib);

        const gHtml = gm.combined
          ? `${fmt(gm.value)}<span class="grant-combined">${gm.combinedTag}</span>`
          : fmt(gm.value);
        const gExp = gm.combined
          ? `${fmt(gm.value)} ${gm.combinedTag}`
          : Number(fmt(gm.value));

        const textMap = { sl, div, const: "", taluk: "", lekka: lek };
        const rowObj = bucketToMaps(bucket, gHtml, gExp, textMap, textMap);

        const tr = document.createElement("tr");
        tr.className = "data-row";
        tr.innerHTML = buildRowHtml(visibleCols, rowObj);
        tr.addEventListener("click", () => openWorkModal(`${div} — ${lek} (${works.length} ಕಾಮಗಾರಿಗಳು)`, works));
        tbody.appendChild(tr);

        LAST_EXPORT_ROWS.push(buildRowExport(visibleCols, rowObj));
        LAST_EXPORT_ROW_TYPES.push("data");
        sl++;
        totalDataRows++;
      });

      addBucket(grand, divTotal, divTotal.grant);
      const subText = makeSummaryTextMap(visibleCols, div, `👉 ${div} ಒಟ್ಟು`);
      const subObj = bucketToMaps(divTotal, fmt(divTotal.grant), Number(fmt(divTotal.grant)), subText, subText);

      const subTr = document.createElement("tr");
      subTr.className = "subtotal-row";
      subTr.innerHTML = buildRowHtml(visibleCols, subObj);
      tbody.appendChild(subTr);

      LAST_EXPORT_ROWS.push(buildRowExport(visibleCols, subObj));
      LAST_EXPORT_ROW_TYPES.push("sub");

    } else {
      // ----- MATHAKSHETHRA WISE / TALUK WISE MODE -----
      const subMap = new Map();
      divWorks.forEach(w => {
        const subName = VIEW_MODE === "jille"
          ? (w[IX.DIST] || "—")
          : VIEW_MODE === "mathakshethra"
            ? (w[IX.CONST] || "—")
            : (w[IX.TALUK] || "—");
        const con = w[IX.CONST] || "—";
        const lek = w[IX.LEKKA];

        if (!subMap.has(subName)) subMap.set(subName, new Map());
        const lMap = subMap.get(subName);
        if (!lMap.has(lek)) lMap.set(lek, { bucket: emptyBucket(), works: [], consts: new Set() });
        const lObj = lMap.get(lek);
        addWorkToBucket(lObj.bucket, w);
        lObj.works.push(w);
        if (con && con !== "—") lObj.consts.add(con);
      });

      const divTotal = emptyBucket();
      const divGrantKeys = new Set();

      [...subMap.keys()].sort().forEach(subName => {
        const lMap = subMap.get(subName);
        const subTotal = emptyBucket();
        let sl = 1;

        [...lMap.keys()].sort().forEach(lek => {
          const { bucket, works, consts } = lMap.get(lek);
          finalizeBucket(bucket);
          addBucket(subTotal, bucket, 0);

          // Add Division-level grant once per head/combined group
          const gm = getGrantMeta(div, lek);
          let gAdd = 0;
          if (!divGrantKeys.has(gm.key)) {
            divGrantKeys.add(gm.key);
            gAdd = gm.value;
          }
          addBucket(divTotal, bucket, gAdd);

          const divGrantTag = gm.combined
            ? `${gm.combinedTag} • ${div}`
            : `(${div} ವಿಭಾಗ)`;
          const gHtml = gm.value > 0
            ? `${fmt(gm.value)}<span class="grant-combined">${divGrantTag}</span>`
            : "0.00";
          const gExp = gm.value > 0
            ? `${fmt(gm.value)} ${divGrantTag}`
            : 0;

          const distLabel = VIEW_MODE === "jille" ? subName : "";
          const constLabel = VIEW_MODE === "taluk" ? ([...consts].join(", ") || "—") : (VIEW_MODE === "mathakshethra" ? subName : "");
          const talLabel = VIEW_MODE === "taluk" ? subName : "";
          const textMap = { sl, div, dist: distLabel, const: constLabel, taluk: talLabel, lekka: lek };
          const rowObj = bucketToMaps(bucket, gHtml, gExp, textMap, textMap);

          const tr = document.createElement("tr");
          tr.className = "data-row";
          tr.innerHTML = buildRowHtml(visibleCols, rowObj);
          tr.addEventListener("click", () => openWorkModal(`${div} / ${subName} — ${lek} (${works.length} ಕಾಮಗಾರಿಗಳು)`, works));
          tbody.appendChild(tr);

          LAST_EXPORT_ROWS.push(buildRowExport(visibleCols, rowObj));
          LAST_EXPORT_ROW_TYPES.push("data");
          sl++;
          totalDataRows++;
        });

        // Mathakshethra / Taluk Subtotal Row (Light Peach)
        const subText = makeSummaryTextMap(visibleCols, div, `👉 ${subName} ಒಟ್ಟು`);
        const subObj = bucketToMaps(subTotal, "-", "-", subText, subText);

        const subTr = document.createElement("tr");
        subTr.className = "subtotal-row";
        subTr.innerHTML = buildRowHtml(visibleCols, subObj);
        tbody.appendChild(subTr);

        LAST_EXPORT_ROWS.push(buildRowExport(visibleCols, subObj));
        LAST_EXPORT_ROW_TYPES.push("sub");
      });

      // Division Grand Total Row at End of Each Division (Rose/Pink Highlight)
      addBucket(grand, divTotal, divTotal.grant);
      const divSubText = makeSummaryTextMap(visibleCols, div, `👉 ${div} ಒಟ್ಟು`);
      const divSubObj = bucketToMaps(divTotal, fmt(divTotal.grant), Number(fmt(divTotal.grant)), divSubText, divSubText);

      const divTr = document.createElement("tr");
      divTr.className = "subtotal-row div-grand-subtotal";
      divTr.innerHTML = buildRowHtml(visibleCols, divSubObj);
      tbody.appendChild(divTr);

      LAST_EXPORT_ROWS.push(buildRowExport(visibleCols, divSubObj));
      LAST_EXPORT_ROW_TYPES.push("divSub");
    }
  });

  // 3. GRAND TOTAL ROW (Bottom Footer)
  const grandText = makeSummaryTextMap(visibleCols, "ಉತ್ತರ ವಲಯ", "ಒಟ್ಟು (GRAND TOTAL)");
  const grandObj = bucketToMaps(grand, fmt(grand.grant), Number(fmt(grand.grant)), grandText, grandText);

  const gTr = document.createElement("tr");
  gTr.className = "grand-row";
  gTr.innerHTML = buildRowHtml(visibleCols, grandObj);
  tfoot.appendChild(gTr);

  LAST_EXPORT_ROWS.push(buildRowExport(visibleCols, grandObj));
  LAST_EXPORT_ROW_TYPES.push("grand");

  if (el("rowCountMeta")) {
    el("rowCountMeta").textContent = `${totalDataRows} ಸಾಲುಗಳು • ${fmtInt(grand.totCnt)} ಕಾಮಗಾರಿಗಳು`;
  }

  requestAnimationFrame(syncStickyLeftOffsets);
}

// ================= COMPLETE DETAILS RENDERER (ALL 31 COLUMNS) =================
function renderCompleteDetails(filtered, visibleCols) {
  const tbody = el("abstractBody");
  const tfoot = el("abstractFoot");

  if (!WORK_NAMES) {
    tbody.innerHTML = `<tr><td colspan="${visibleCols.length}" style="padding:32px;color:#1e3a8a;">ಸಂಪೂರ್ಣ ಕಾಮಗಾರಿಗಳ ವಿವರಗಳನ್ನು ಲೋಡ್ ಮಾಡಲಾಗುತ್ತಿದೆ...</td></tr>`;
    ensureWorkNamesLoaded().then(() => {
      if (VIEW_MODE === "complete") renderDashboard();
    });
    return;
  }

  // Optional keyword search inside Complete Details
  const q = COMPLETE_SEARCH.trim().toLowerCase();
  const list = !q ? filtered : filtered.filter(w => {
    const d = getWorkDetail(w);
    const hay = `${w[IX.DIV]} ${w[IX.DIST]} ${w[IX.TALUK]} ${w[IX.CONST]} ${w[IX.LEKKA]} ${w[IX.STATUS]} ${d[0] || ""} ${d[2] || ""} ${d[3] || ""} ${d[5] || ""} ${d[9] || ""}`.toLowerCase();
    return hay.includes(q);
  });

  if (!list.length) {
    tbody.innerHTML = `<tr><td colspan="${visibleCols.length}" style="padding:28px;color:#64748b;">ಆಯ್ಕೆ ಮಾಡಿದ ಫಿಲ್ಟರ್‌ಗಳಿಗೆ ಯಾವುದೇ ಕಾಮಗಾರಿಗಳು ಕಂಡುಬಂದಿಲ್ಲ.</td></tr>`;
    if (el("rowCountMeta")) el("rowCountMeta").textContent = "0 ಕಾಮಗಾರಿಗಳು";
    if (el("pageInfo")) el("pageInfo").textContent = "Page 0 / 0";
    return;
  }

  // Pagination calculation
  const totalCount = list.length;
  const pageSize = COMPLETE_PAGE_SIZE === "ALL" ? totalCount : Number(COMPLETE_PAGE_SIZE || 100);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  if (COMPLETE_PAGE > totalPages) COMPLETE_PAGE = totalPages;
  if (COMPLETE_PAGE < 1) COMPLETE_PAGE = 1;

  const startIdx = (COMPLETE_PAGE - 1) * pageSize;
  const endIdx = Math.min(startIdx + pageSize, totalCount);

  if (el("pageInfo")) el("pageInfo").textContent = `Page ${COMPLETE_PAGE} / ${totalPages} (${fmtInt(startIdx + 1)}–${fmtInt(endIdx)} of ${fmtInt(totalCount)})`;
  if (el("btnPrevPage")) el("btnPrevPage").disabled = COMPLETE_PAGE <= 1;
  if (el("btnNextPage")) el("btnNextPage").disabled = COMPLETE_PAGE >= totalPages;

  // Build totals + full export rows (ALL filtered rows, not just current page)
  const totals = { est: 0, ayacut: 0, cont: 0, rev: 0, mar26: 0, exp2627: 0, totExp: 0, pendBill: 0, bal: 0 };
  const pageHtmlParts = [];

  for (let i = 0; i < totalCount; i++) {
    const w = list[i];
    const d = getWorkDetail(w);
    const est = Number(w[IX.EST] || 0);
    const ayacutNum = parseFloat(String(d[1] || "").replace(/,/g, "")) || 0;
    const cont = Number(w[IX.CONT] || 0);
    const rev = Number(w[IX.REV] || 0);
    const mar26 = Number(w[IX.MAR26] || 0);
    const exp2627 = Number(w[IX.EXP2627] || 0);
    const totExp = mar26 + exp2627;
    const pendBill = Number(w[IX.PEND_BILL] || 0);
    const bal = rev - totExp;

    totals.est += est;
    totals.ayacut += ayacutNum;
    totals.cont += cont;
    totals.rev += rev;
    totals.mar26 += mar26;
    totals.exp2627 += exp2627;
    totals.totExp += totExp;
    totals.pendBill += pendBill;
    totals.bal += bal;

    const rowMap = {
      sl: i + 1,
      div: w[IX.DIV] || "-",
      dist: w[IX.DIST] || "-",
      taluk: w[IX.TALUK] || "-",
      const: w[IX.CONST] || "-",
      lekka: w[IX.LEKKA] || "-",
      workName: d[0] || "-",
      sf: w[IX.SF] || "-",
      est: Number(fmt(est)),
      ayacut: d[1] || "-",
      goNo: d[2] || "-",
      goDate: fmtDisplayDate(w[IX.GO_DATE]),
      tsNo: d[3] || "-",
      tsDate: fmtDisplayDate(d[4]),
      cont: Number(fmt(cont)),
      contractor: d[5] || "-",
      rev: Number(fmt(rev)),
      period: d[6] || "-",
      woDate: fmtDisplayDate(w[IX.WO_DATE]),
      startDate: fmtDisplayDate(d[7]),
      dueDate: fmtDisplayDate(w[IX.DUE_DATE]),
      compDate: fmtDisplayDate(d[8]),
      mar26: Number(fmt(mar26)),
      exp2627: Number(fmt(exp2627)),
      totExp: Number(fmt(totExp)),
      pendBill: Number(fmt(pendBill)),
      bal: Number(fmt(bal)),
      status: w[IX.STATUS] || "-",
      stage: d[9] || "-",
      cc: d[10] || "-",
      appYear: d[11] || "-"
    };

    LAST_EXPORT_ROWS.push(visibleCols.map(c => rowMap[c.key] ?? ""));
    LAST_EXPORT_ROW_TYPES.push("data");

    // Only build DOM HTML for rows on the current page (keeps UI instant!)
    if (i >= startIdx && i < endIdx) {
      const cells = visibleCols.map(c => {
        const val = ["est", "cont", "rev", "mar26", "exp2627", "totExp", "pendBill", "bal"].includes(c.key)
          ? fmt(rowMap[c.key])
          : rowMap[c.key];
        return `<td class="${c.cls || ""}">${val}</td>`;
      }).join("");
      pageHtmlParts.push(`<tr class="data-row">${cells}</tr>`);
    }
  }

  tbody.innerHTML = pageHtmlParts.join("");

  // Sticky Grand Total Footer across all filtered works
  const totMap = {
    sl: "", div: "ಒಟ್ಟು", dist: "-", taluk: "-", const: "-", lekka: `${fmtInt(totalCount)} ಕಾಮಗಾರಿಗಳು`,
    workName: "ಒಟ್ಟು (GRAND TOTAL)", sf: "",
    est: Number(fmt(totals.est)), ayacut: Number(fmt(totals.ayacut)),
    goNo: "", goDate: "", tsNo: "", tsDate: "",
    cont: Number(fmt(totals.cont)), contractor: "",
    rev: Number(fmt(totals.rev)), period: "", woDate: "", startDate: "", dueDate: "", compDate: "",
    mar26: Number(fmt(totals.mar26)), exp2627: Number(fmt(totals.exp2627)),
    totExp: Number(fmt(totals.totExp)), pendBill: Number(fmt(totals.pendBill)), bal: Number(fmt(totals.bal)),
    status: "", stage: "", cc: "", appYear: ""
  };

  const gCells = visibleCols.map(c => {
    const val = ["est", "ayacut", "cont", "rev", "mar26", "exp2627", "totExp", "pendBill", "bal"].includes(c.key)
      ? fmt(totMap[c.key])
      : (totMap[c.key] ?? "");
    return `<td class="${c.cls || ""}">${val}</td>`;
  }).join("");
  tfoot.innerHTML = `<tr class="grand-row">${gCells}</tr>`;

  LAST_EXPORT_ROWS.push(visibleCols.map(c => totMap[c.key] ?? ""));
  LAST_EXPORT_ROW_TYPES.push("grand");

  if (el("rowCountMeta")) {
    el("rowCountMeta").textContent = `${fmtInt(totalCount)} ಕಾಮಗಾರಿಗಳು`;
  }
  requestAnimationFrame(syncStickyLeftOffsets);
}
// ================= WORK DRILL-DOWN MODAL =================
async function ensureWorkNamesLoaded() {
  if (WORK_NAMES) return;
  try {
    const res = await fetch(`${FIREBASE_DB_URL.replace(/\/$/, "")}${NAMES_PATH}`);
    if (res.ok) {
      const arr = await res.json();
      WORK_NAMES = Array.isArray(arr) ? arr : [];
    } else {
      WORK_NAMES = [];
    }
  } catch (e) {
    WORK_NAMES = [];
  }
}

function getWorkDetail(w) {
  if (!WORK_NAMES) return [];
  const idx = WORK_INDEX_MAP.get(w);
  if (idx === undefined) return [];
  const entry = WORK_NAMES[idx];
  return Array.isArray(entry) ? entry : [entry || ""];
}

function getWorkName(w) {
  return getWorkDetail(w)[0] || "—";
}

async function openWorkModal(title, works) {
  MODAL_WORKS = works;
  if (el("modalTitle")) el("modalTitle").textContent = title;
  if (el("modalSearch")) el("modalSearch").value = "";
  if (el("modalBody")) {
    el("modalBody").innerHTML = '<tr><td colspan="14" style="padding:22px;color:#475569;">ಕಾಮಗಾರಿಗಳ ಹೆಸರು ಲೋಡ್ ಆಗುತ್ತಿದೆ...</td></tr>';
  }
  el("workModal")?.classList.remove("hidden");
  await ensureWorkNamesLoaded();
  renderModalRows(works);
}

function renderModalRows(list) {
  const body = el("modalBody");
  if (!body) return;
  const maxShow = 300;
  const slice = list.slice(0, maxShow);

  body.innerHTML = slice.map((w, idx) => {
    const totExp = Number(w[IX.MAR26] || 0) + Number(w[IX.EXP2627] || 0);
    const bal = Number(w[IX.REV] || 0) - totExp;
    return `<tr>
      <td>${idx + 1}</td>
      <td>${w[IX.DIST]}</td>
      <td>${w[IX.TALUK]}</td>
      <td>${w[IX.CONST]}</td>
      <td class="work-name">${getWorkName(w)}</td>
      <td>${w[IX.SF]}</td>
      <td>${fmt(w[IX.EST])}</td>
      <td>${fmt(w[IX.REV])}</td>
      <td>${fmt(totExp)}</td>
      <td>${fmt(bal)}</td>
      <td>${w[IX.GO_DATE] || "—"}</td>
      <td>${w[IX.WO_DATE] || "—"}</td>
      <td>${w[IX.DUE_DATE] || "—"}</td>
      <td><strong>${w[IX.STATUS]}</strong></td>
    </tr>`;
  }).join("");

  if (list.length > maxShow) {
    body.innerHTML += `<tr><td colspan="14" style="padding:10px;color:#64748b;">
      Showing first ${maxShow} of ${list.length} works. Use search above to narrow down.
    </td></tr>`;
  }
}

el("modalSearch")?.addEventListener("input", e => {
  const q = e.target.value.trim().toLowerCase();
  if (!q) return renderModalRows(MODAL_WORKS);
  const matched = MODAL_WORKS.filter(w =>
    (getWorkName(w) + " " + w[IX.DIST] + " " + w[IX.TALUK] + " " + w[IX.CONST] + " " + w[IX.STATUS])
      .toLowerCase()
      .includes(q)
  );
  renderModalRows(matched);
});

el("modalClose")?.addEventListener("click", () => el("workModal")?.classList.add("hidden"));
el("workModal")?.addEventListener("click", e => {
  if (e.target === el("workModal")) el("workModal").classList.add("hidden");
});
// ================= EXCEL & PDF DOWNLOAD (COLOURED + VISIBLE COLUMNS + ರೂ. ಲಕ್ಷಗಳಲ್ಲಿ) =================
el("btnExcel")?.addEventListener("click", () => {
  if (!LAST_EXPORT_ROWS.length || !LAST_VISIBLE_COLS.length) return;

  const colCount = LAST_VISIBLE_COLS.length;
  const visibleHeaders = LAST_VISIBLE_COLS.map(c => c.label);
  const colNums = LAST_VISIBLE_COLS.map((_, i) => i + 1);
  const modeLabel = VIEW_MODE === "division" ? "Division_Wise"
    : VIEW_MODE === "jille" ? "Jille_Wise"
    : VIEW_MODE === "mathakshethra" ? "Mathakshethra_Wise"
    : VIEW_MODE === "complete" ? "Complete_Details"
    : "Taluk_Wise";

  const titleRow = Array(colCount).fill("");
  titleRow[0] = "ಸಣ್ಣ ನೀರಾವರಿ ಮತ್ತು ಅಂತರ್ಜಲ ಅಭಿವೃದ್ಧಿ ಇಲಾಖೆ — ಉತ್ತರ ವಲಯ, ವಿಜಯಪುರ (2026-27)";

  const metaRow = Array(colCount).fill("");
  metaRow[0] = "View: " + modeLabel + " | Filter: " + (el("currentlyShowing")?.textContent || "All Works");
  metaRow[colCount - 1] = "(ರೂ. ಲಕ್ಷಗಳಲ್ಲಿ)";

  const sheetData = [titleRow, metaRow, visibleHeaders, colNums, ...LAST_EXPORT_ROWS];
  const ws = XLSX.utils.aoa_to_sheet(sheetData);

  // Merge title row across all visible columns
  ws["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: colCount - 1 } }];
  ws["!cols"] = LAST_VISIBLE_COLS.map(c => ({ wch: c.wch || 14 }));
  ws["!rows"] = [{ hpt: 24 }, { hpt: 18 }, { hpt: 44 }, { hpt: 20 }];

  const thinBorder = {
    top: { style: "thin", color: { rgb: "64748B" } },
    bottom: { style: "thin", color: { rgb: "64748B" } },
    left: { style: "thin", color: { rgb: "64748B" } },
    right: { style: "thin", color: { rgb: "64748B" } }
  };

  for (let r = 0; r < sheetData.length; r++) {
    const rowType = r >= 4 ? (LAST_EXPORT_ROW_TYPES[r - 4] || "data") : "";
    const isZoneSub = rowType === "zoneSub";
    const isDivSub = rowType === "divSub";
    const isSub = rowType === "sub";
    const isGrand = rowType === "grand";

    for (let c = 0; c < colCount; c++) {
      const addr = XLSX.utils.encode_cell({ r, c });
      if (!ws[addr]) ws[addr] = { t: "s", v: "" };

      if (r === 0) {
        ws[addr].s = {
          font: { bold: true, sz: 13, color: { rgb: "0F2547" } },
          alignment: { horizontal: "center", vertical: "center" }
        };
      } else if (r === 1) {
        ws[addr].s = {
          font: { bold: true, sz: 10, color: { rgb: "0F2547" } },
          alignment: { horizontal: c === colCount - 1 ? "right" : "left", vertical: "center" }
        };
      } else if (r === 2) {
        // Sky-Blue Header Row (matches 2nd pic)
        ws[addr].s = {
          fill: { fgColor: { rgb: "D6E6F5" } },
          font: { bold: true, sz: 10, color: { rgb: "000000" } },
          alignment: { horizontal: "center", vertical: "center", wrapText: true },
          border: thinBorder
        };
      } else if (r === 3) {
        // Blush-Pink Column Numbers Row (matches 2nd pic)
        ws[addr].s = {
          fill: { fgColor: { rgb: "F3D0DB" } },
          font: { bold: true, sz: 10, color: { rgb: "000000" } },
          alignment: { horizontal: "center", vertical: "center" },
          border: thinBorder
        };
      } else if (isGrand) {
        ws[addr].s = {
          fill: { fgColor: { rgb: "16325C" } },
          font: { bold: true, sz: 10, color: { rgb: "FFFFFF" } },
          alignment: { horizontal: "center", vertical: "center", wrapText: true },
          border: thinBorder
        };
      } else if (isDivSub) {
        // Division Grand Total Row in Mathakshethra / Taluk mode (Rose/Pink)
        ws[addr].s = {
          fill: { fgColor: { rgb: "D99694" } },
          font: { bold: true, sz: 10, color: { rgb: "000000" } },
          alignment: { horizontal: "center", vertical: "center", wrapText: true },
          border: thinBorder
        };
      } else if (isZoneSub || isSub) {
        // Peach Subtotal Row
        ws[addr].s = {
          fill: { fgColor: { rgb: isZoneSub ? "FAD8C3" : "FDE6D8" } },
          font: { bold: true, sz: 10, color: { rgb: "000000" } },
          alignment: { horizontal: "center", vertical: "center", wrapText: true },
          border: thinBorder
        };
      } else {
        // White Data Row — Centered & Bolded
        ws[addr].s = {
          fill: { fgColor: { rgb: "FFFFFF" } },
          font: { bold: false, sz: 10, color: { rgb: "000000" } },
          alignment: { horizontal: "center", vertical: "center", wrapText: true },
          border: thinBorder
        };
      }

      // Format 2-decimal currency columns cleanly in Excel
      const colKey = LAST_VISIBLE_COLS[c]?.key;
      if (r >= 4 && !isGrand && (colKey === "workName" || colKey === "stage" || colKey === "contractor")) {
        ws[addr].s.alignment = { horizontal: "left", vertical: "center", wrapText: true };
      }
      if (r >= 4 && typeof ws[addr].v === "number" &&
          ["est", "sEst", "fEst", "totEst", "cont", "rev", "grant", "mar26", "exp2627", "totExp", "pendBill", "bal"].includes(colKey)) {
        ws[addr].z = "0.00";
      }
    }
  }

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, modeLabel);
  const stamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `North_Zone_${modeLabel}_${stamp}.xlsx`);
});

el("btnPdf")?.addEventListener("click", () => window.print());

// ================= EVENT WIRING =================
Object.values(MULTI_WRAPPER_IDS).forEach(id => {
  const wrap = el(id);
  const trigger = wrap?.querySelector(".ms-trigger");
  const menu = wrap?.querySelector(".ms-menu");
  trigger?.addEventListener("click", e => {
    e.stopPropagation();
    const isOpen = wrap.classList.contains("open");
    document.querySelectorAll(".multi-select.open").forEach(m => m.classList.remove("open"));
    if (!isOpen) wrap.classList.add("open");
  });
  menu?.addEventListener("click", e => e.stopPropagation());
});

document.addEventListener("click", () => {
  document.querySelectorAll(".multi-select.open").forEach(m => m.classList.remove("open"));
});

filters.dist?.addEventListener("change", () => { updateDependentDropdowns(); renderDashboard(); });
filters.taluk?.addEventListener("change", () => { updateDependentDropdowns(); renderDashboard(); });

["sf", "consti", "overdueRange", "goRange", "woYear"].forEach(k => {
  filters[k]?.addEventListener("change", renderDashboard);
});

let estDebounceTimer = null;
[estMinEl, estMaxEl].forEach(inp => {
  inp?.addEventListener("input", () => {
    clearTimeout(estDebounceTimer);
    estDebounceTimer = setTimeout(renderDashboard, 200);
  });
});

el("btnOverdue")?.addEventListener("click", () => {
  OVERDUE_TOGGLE = !OVERDUE_TOGGLE;
  el("btnOverdue").classList.toggle("active", OVERDUE_TOGGLE);
  renderDashboard();
});

el("btnReset")?.addEventListener("click", () => {
  ["status", "lekka", "div"].forEach(k => {
    MULTI_SELECTED[k].clear();
    syncMultiSelectUI(k);
  });
  if (estMinEl) estMinEl.value = "";
  if (estMaxEl) estMaxEl.value = "";
  COMPLETE_SEARCH = "";
  COMPLETE_PAGE = 1;
  if (el("completeSearch")) el("completeSearch").value = "";
  OVERDUE_TOGGLE = false;
  el("btnOverdue")?.classList.remove("active");
  updateDependentDropdowns();
  renderDashboard();
});

el("btnShowAllCols")?.addEventListener("click", () => {
  HIDDEN_COLS.clear();
  renderDashboard();
});

document.querySelectorAll(".view-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".view-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    VIEW_MODE = btn.dataset.mode;
    renderDashboard();
  });
});

el("btnRefresh")?.addEventListener("click", () => loadData(true));
window.addEventListener("resize", syncStickyLeftOffsets);

let completeSearchTimer = null;
el("completeSearch")?.addEventListener("input", e => {
  COMPLETE_SEARCH = e.target.value || "";
  COMPLETE_PAGE = 1;
  clearTimeout(completeSearchTimer);
  completeSearchTimer = setTimeout(renderDashboard, 200);
});

el("pageSizeSelect")?.addEventListener("change", e => {
  COMPLETE_PAGE_SIZE = e.target.value;
  COMPLETE_PAGE = 1;
  renderDashboard();
});

el("btnPrevPage")?.addEventListener("click", () => {
  if (COMPLETE_PAGE > 1) { COMPLETE_PAGE--; renderDashboard(); }
});

el("btnNextPage")?.addEventListener("click", () => {
  COMPLETE_PAGE++;
  renderDashboard();
});
// Start
loadData(false);
el("btnSyncSheet")?.addEventListener("click", async () => {
  const btn = el("btnSyncSheet");
  const overlay = el("loadingOverlay");
  const loadingMsg = document.querySelector("#loadingOverlay p");
  const defaultMsg = "ಉತ್ತರ ವಲಯದ ದತ್ತಾಂಶವನ್ನು ಲೋಡ್ ಮಾಡಲಾಗುತ್ತಿದೆ...";

  if (!APPS_SCRIPT_SYNC_URL || APPS_SCRIPT_SYNC_URL.includes("PASTE_YOUR")) {
    alert("Please paste your Apps Script Web App URL in app.js first.");
    return;
  }

  btn.disabled = true;
  btn.style.opacity = "0.65";
  btn.style.cursor = "wait";
  if (loadingMsg) loadingMsg.textContent = "Google Sheet ನಿಂದ ಹೊಸ ದತ್ತಾಂಶವನ್ನು ಸಿಂಕ್ ಮಾಡಲಾಗುತ್ತಿದೆ... (10–15 ಸೆಕೆಂಡ್)";
  overlay?.classList.remove("hidden");

  try {
    const res = await fetch(`${APPS_SCRIPT_SYNC_URL}?t=${Date.now()}`);
    const result = await res.json();
    if (!result.ok) throw new Error(result.message || "Sheet sync failed");

    if (loadingMsg) loadingMsg.textContent = "ಹೊಸ ದತ್ತಾಂಶವನ್ನು ಲೋಡ್ ಮಾಡಲಾಗುತ್ತಿದೆ...";
    await loadData(true);
  } catch (err) {
    console.error(err);
    alert("Sheet sync error: " + err.message);
  } finally {
    if (loadingMsg) loadingMsg.textContent = defaultMsg;
    overlay?.classList.add("hidden");
    btn.disabled = false;
    btn.style.opacity = "";
    btn.style.cursor = "";
  }
});
