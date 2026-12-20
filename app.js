// ================= CONFIGURATION =================
const FIREBASE_DB_URL      = "https://mi-north-zone-abstract-default-rtdb.asia-southeast1.firebasedatabase.app";
const APPS_SCRIPT_SYNC_URL = "https://script.google.com/macros/s/AKfycbxXFNVK7F_m429Qamo9d2LK_7fQtok44pP6mrphWPwIfOR0UGgx30I-0XFOnk0wVYBV/exec";
const FIREBASE_PATH        = "/north_zone.json";
const NAMES_PATH           = "/north_zone_names.json";
const CACHE_KEY            = "mi_north_zone_cache_v3";
const HISTORY_BASE_PATH         = "/north_zone_history_v1";
const ARCHIVE_RESTART_PASSWORD  = "north";
const NIGHTLY_SNAPSHOT_HOUR_IST = 21;
const NIGHTLY_SNAPSHOT_MIN_IST  = 30;
const DEFAULT_SENDER_EMAIL      = "ceminorthzone@gmail.com";

// Compact array indices (16-field format from Code.gs)
const IX = {
  DIV: 0, DIST: 1, TALUK: 2, CONST: 3, LEKKA: 4,
  SF: 5, EST: 6, GO_DATE: 7, CONT: 8, REV: 9, WO_DATE: 10,
  DUE_DATE: 11, MAR26: 12, EXP2627: 13, PEND_BILL: 14, STATUS: 15
};

// Fixed HOA Order (Matches Pic 1 + North Zone aliases)
const HOA_ORDER_LIST = [
  ["NT"],
  ["MOT"],
  ["APB"],
  ["LIS"],
  ["FMP"],
  ["PV"],
  ["KHARLAND", "PV KHARLAND"],
  ["PMKSY-SMI", "PMKSY"],
  ["KMERC"],
  ["SCP BOREWELL", "SCP-BOREWELL", "SCPBOREWELL"],
  ["SCP CHECKDAM", "SCP-CHECKDAM", "SCPCHECKDAM"],
  ["SCP LIS", "SCP-LIS", "SCPLIS"],
  ["TSP BOREWELL", "TSP-BOREWELL", "TSPBOREWELL"],
  ["TSP CHECKDAM", "TSP-CHECKDAM", "TSPCHECKDAM"],
  ["TSP LIS", "TSP-LIS", "TSPLIS"],
  ["NMOT", "N MOT"],
  ["N FMP", "NFMP"],
  ["N LIS", "NLIS"],
  ["N APB", "NAPB"]
];

function normalizeHoaKey(name) {
  return String(name || "").toUpperCase().replace(/\s+/g, " ").trim();
}

function getHoaRank(lekka) {
  const norm = normalizeHoaKey(lekka);
  const compact = norm.replace(/[\s\-_]/g, "");
  for (let i = 0; i < HOA_ORDER_LIST.length; i++) {
    for (const alias of HOA_ORDER_LIST[i]) {
      if (norm === alias || compact === alias.replace(/[\s\-_]/g, "")) {
        return i;
      }
    }
  }
  return 999;
}

function sortByHoaOrder(list) {
  return [...list].sort((a, b) => {
    const ra = getHoaRank(a);
    const rb = getHoaRank(b);
    if (ra !== rb) return ra - rb;
    return String(a).localeCompare(String(b));
  });
}

// App State
let ALL_WORKS = [];
let WORK_NAMES = null;
let WORK_INDEX_MAP = new WeakMap();
let GRANTS = {};
let LAST_VISIBLE_COLS = [];
let LAST_EXPORT_ROWS = [];
let LAST_EXPORT_ROW_TYPES = [];
let LAST_EXPORT_MERGES = [];
let OVERDUE_TOGGLE = false;
let VIEW_MODE = "division"; // 'division' | 'jille' | 'mathakshethra' | 'taluk' | 'scptsp' | 'complete'
let MODAL_WORKS = [];
let COMPLETE_PAGE = 1;
let COMPLETE_PAGE_SIZE = 100;
let COMPLETE_SEARCH = "";
const HIDDEN_COLS = new Set();

// DOM References
const el = id => document.getElementById(id);
const fSFEl = el("fSF");
const estMinEl = el("fEstMin");
const estMaxEl = el("fEstMax");

// All 9 Multi-Select Filters
const MULTI_KEYS = ["status", "lekka", "div", "dist", "taluk", "consti", "overdueRange", "goRange", "woYear"];

const MULTI_SELECTED = {
  status: new Set(),
  lekka: new Set(),
  div: new Set(),
  dist: new Set(),
  taluk: new Set(),
  consti: new Set(),
  overdueRange: new Set(),
  goRange: new Set(),
  woYear: new Set()
};

const MULTI_WRAPPER_IDS = {
  status: "msStatus",
  lekka: "msLekka",
  div: "msDiv",
  dist: "msDist",
  taluk: "msTaluk",
  consti: "msConst",
  overdueRange: "msOverdue",
  goRange: "msGoFY",
  woYear: "msWoFY"
};

const STATUS_OPTIONS = ["CP", "CF", "P", "TBS", "TP", "ETS", "OTH", "CBW"];

const OVERDUE_OPTIONS = [
  { value: "OVERDUE_ANY", label: "All Overdue Works" },
  { value: "0-1", label: "< 1 Year Overdue" },
  { value: "1-2", label: "1 – 2 Years Overdue" },
  { value: "2-3", label: "2 – 3 Years Overdue" },
  { value: "3+",  label: "3 years and above" },
  { value: "3-5", label: "3 – 5 Years Overdue" },
  { value: "5+",  label: "> 5 Years Overdue" }
];

const OVERDUE_LABEL_MAP = Object.fromEntries(OVERDUE_OPTIONS.map(o => [o.value, o.label]));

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

function getOverdueMetrics(w, today) {
  const st = w[IX.STATUS];
  if (st === "CP" || st === "CF") {
    return { days: "-", years: "-", daysNum: 0 };
  }
  const due = parseIsoDate(w[IX.DUE_DATE]);
  if (!due) return { days: "-", years: "-", daysNum: 0 };

  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const startOfDue = new Date(due.getFullYear(), due.getMonth(), due.getDate());
  if (startOfDue >= startOfToday) {
    return { days: "-", years: "-", daysNum: 0 };
  }

  const diffDays = Math.floor((startOfToday - startOfDue) / 86400000);
  const diffYears = (diffDays / 365.25).toFixed(1);
  return { days: diffDays, years: diffYears, daysNum: diffDays };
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

function classifyScpTsp(lekka) {
  const u = normalizeHoaKey(lekka);
  let scheme = null;
  if (u.startsWith("SCP")) scheme = "SCP";
  else if (u.startsWith("TSP")) scheme = "TSP";
  if (!scheme) return null;

  let type = null;
  if (u.includes("BORE")) type = "BOREWELL";
  else if (u.includes("CHECK")) type = "CHECKDAM";
  else if (u.includes("LIS")) type = "LIS";
  return type ? { scheme, type } : null;
}

// ================= COLUMN DEFINITIONS (FOR HIDE / UNHIDE & EXPORT) =================
function getAllColumnsForMode() {
  if (VIEW_MODE === "complete") {
    return [
      { key: "sl",          label: "ಕ್ರ.ಸಂ", cls: "col-sl", wch: 7 },
      { key: "div",         label: "ವಿಭಾಗ", cls: "col-div", wch: 14 },
      { key: "dist",        label: "ಜಿಲ್ಲೆ", cls: "col-wrap", wch: 15 },
      { key: "taluk",       label: "ತಾಲ್ಲೂಕು", cls: "col-wrap", wch: 16 },
      { key: "const",       label: "ಮತಕ್ಷೇತ್ರ", cls: "col-wrap", wch: 16 },
      { key: "lekka",       label: "ಲೆಕ್ಕ ಶೀರ್ಷಿಕೆ", cls: "col-wrap", wch: 15 },
      { key: "workName",    label: "ಕಾಮಗಾರಿ ಹೆಸರು", cls: "col-workname", wch: 46 },
      { key: "sf",          label: "S / F", cls: "col-st", wch: 7 },
      { key: "est",         label: "ಮೂಲ ಅಂದಾಜು ಮೊತ್ತ (ರೂ.ಲಕ್ಷಗಳಲ್ಲಿ)", cls: "", wch: 15 },
      { key: "ayacut",      label: "ಅಚ್ಚುಕಟ್ಟು (ಸೃಷ್ಟಿಸಿದ/ಸ್ಥಿರೀಕರಿಸಿದ) (ಹೆಕ್ಟೇರ್ ಗಳಲ್ಲಿ)", cls: "", wch: 14 },
      { key: "goNo",        label: "ಅನುಮೋದಿತ ಸರ್ಕಾರದ ಆದೇಶ ಸಂಖ್ಯೆ", cls: "col-wrap", wch: 22 },
      { key: "goDate",      label: "ಸರ್ಕಾರದ ಆದೇಶ ದಿನಾಂಕ", cls: "", wch: 13 },
      { key: "tsNo",        label: "ತಾಂತ್ರಿಕ ಮಂಜೂರಾತಿ ಸಂಖ್ಯೆ", cls: "col-wrap", wch: 20 },
      { key: "tsDate",      label: "ತಾಂತ್ರಿಕ ಮಂಜೂರಾತಿ ದಿನಾಂಕ", cls: "", wch: 13 },
      { key: "cont",        label: "ಗುತ್ತಿಗೆ ಮೊತ್ತ (ಜಿ.ಎಸ್.ಟಿ ಸೇರಿದಂತೆ)", cls: "", wch: 14 },
      { key: "contractor",  label: "ಗುತ್ತಿಗೆದಾರರ ಹೆಸರು", cls: "col-stage", wch: 24 },
      { key: "rev",         label: "ಪರಿಷ್ಕೃತ ಅಂದಾಜು ಮೊತ್ತ (ಜಿ.ಎಸ್.ಟಿ ಸೇರಿದಂತೆ)", cls: "", wch: 15 },
      { key: "period",      label: "ಯೋಜನೆಗೆ ನಿಗಧಿಪಡಿಸಿದ ಕಾಲಾವಧಿ (ತಿಂಗಳು)", cls: "", wch: 12 },
      { key: "woDate",      label: "ಕಾರ್ಯಾದೇಶ ನೀಡಿದ ದಿನಾಂಕ", cls: "", wch: 13 },
      { key: "startDate",   label: "ಕಾಮಗಾರಿ ಪ್ರಾರಂಭಿಸಿದ ದಿನಾಂಕ", cls: "", wch: 13 },
      { key: "dueDate",     label: "ಕಾಮಗಾರಿ ಮುಕ್ತಾಯಗೊಳಿಸಬೇಕಾದ ದಿನಾಂಕ", cls: "", wch: 13 },
      { key: "compDate",    label: "ಮುಕ್ತಾಯವಾದ ದಿನಾಂಕ", cls: "", wch: 13 },
      { key: "mar26",       label: "ಮಾರ್ಚ್ 2026 ವರೆಗಿನ ವೆಚ್ಚ", cls: "", wch: 14 },
      { key: "exp2627",     label: "2026-27ನೇ ಸಾಲಿನ ವೆಚ್ಚ", cls: "", wch: 14 },
      { key: "totExp",      label: "ಒಟ್ಟಾರೆ ವೆಚ್ಚ", cls: "", wch: 14 },
      { key: "pendBill",    label: "ಬಾಕಿ ಬಿಲ್ಲಿನ ಮೊತ್ತ", cls: "", wch: 14 },
      { key: "bal",         label: "ಕಾಮಗಾರಿಯನ್ನು ಪೂರ್ಣಗೊಳಿಸಲು ಬೇಕಾಗುವ ಬಾಕಿ ಮೊತ್ತ", cls: "", wch: 16 },
      { key: "status",      label: "CP/CF/P/TBS/TP/ETS", cls: "col-st", wch: 11 },
      { key: "stage",       label: "ಕಾಮಗಾರಿ ಪ್ರಸ್ತುತ ಹಂತ", cls: "col-stage", wch: 28 },
      { key: "cc",          label: "Completion Certificate", cls: "", wch: 12 },
      { key: "appYear",     label: "ಅನುಮೋದನೆಯಾದ ವರ್ಷ", cls: "", wch: 12 },
      { key: "overdueYrs",  label: "Overdue (Years)", cls: "col-overdue-cell", wch: 15 },
      { key: "overdueDays", label: "Overdue in Days (Excluding starting date)", cls: "col-overdue-cell", wch: 24 }
    ];
  }

  const metricCols = [
    { key: "sCnt",     label: "ಮುಂದುವರೆದ ಕಾಮಗಾರಿಗಳ ಸಂಖ್ಯೆ", cls: "", wch: 13 },
    { key: "sEst",     label: "ಮುಂದುವರೆದ ಕಾಮಗಾರಿಗಳ ಅಂದಾಜು ಮೊತ್ತ", cls: "", wch: 15 },
    { key: "fCnt",     label: "ಹೊಸ ಕಾಮಗಾರಿಗಳ ಸಂಖ್ಯೆ", cls: "", wch: 11 },
    { key: "fEst",     label: "ಹೊಸ ಕಾಮಗಾರಿಗಳ ಅಂದಾಜು ಮೊತ್ತ", cls: "", wch: 14 },
    { key: "totCnt",   label: "ಒಟ್ಟು ಕಾಮಗಾರಿಗಳ ಸಂಖ್ಯೆ", cls: "", wch: 12 },
    { key: "totEst",   label: "ಒಟ್ಟು ಅಂದಾಜು ಮೊತ್ತ", cls: "", wch: 15 },
    { key: "cont",     label: "ಗುತ್ತಿಗೆ ಮೊತ್ತ (ಜಿ.ಎಸ್.ಟಿ ಸೇರಿದಂತೆ)", cls: "", wch: 15 },
    { key: "rev",      label: "ಪರಿಷ್ಕೃತ ಅಂದಾಜು ಮೊತ್ತ (ಜಿ.ಎಸ್.ಟಿ ಸೇರಿದಂತೆ)", cls: "", wch: 16 },
    { key: "grant",    label: "2026-27ನೇ ಸಾಲಿಗೆ ಹಂಚಿಕೆಯಾದ ಅನುದಾನ", cls: "col-grant", wch: 22 },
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

  if (VIEW_MODE === "scptsp") {
    return [
      { key: "sl",       label: "ಕ್ರ.ಸಂ", cls: "col-sl", isText: true, wch: 7 },
      { key: "div",      label: "ವಲಯ / ವಿಭಾಗ", cls: "col-div", isText: true, wch: 16 },
      { key: "lekka",    label: "ಲೆಕ್ಕ ಶೀರ್ಷಿಕೆ", cls: "col-wrap", isText: true, wch: 22 },
      { key: "workType", label: "ಬೋರ್‌ವೆಲ್/ ಚೆಕ್‌ಡ್ಯಾಂ/ಏತ ನೀರಾವರಿ", cls: "col-wrap", isText: true, wch: 24 },
      ...metricCols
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
    { key: "sl",    label: "ಕ್ರ.ಸಂ", cls: "col-sl", isText: true, wch: 7 },
    { key: "div",   label: "ವಲಯ / ವಿಭಾಗ", cls: "col-div", isText: true, wch: 16 },
    ...midCols,
    { key: "lekka", label: "ಲೆಕ್ಕ ಶೀರ್ಷಿಕೆ", cls: "col-wrap", isText: true, wch: 22 },
    ...metricCols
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
    const displayLabel = /CP\s*\/\s*CF\s*\/\s*P/i.test(col.label) ? "Progress Status" : col.label;
    chip.innerHTML = `+ ${displayLabel}`;
    chip.addEventListener("click", () => {
      HIDDEN_COLS.delete(col.key);
      renderDashboard();
    });
    list.appendChild(chip);
  });
}

// Recompute exact sticky left offsets (safe with rowspan & full-width banners)
function syncStickyLeftOffsets() {
  const table = el("abstractTable");
  if (!table) return;

  table.querySelectorAll(".sticky-col").forEach(cell => {
    cell.classList.remove("sticky-col", "sticky-col-edge");
    cell.style.left = "";
  });

  const stickyKeys = new Set(["sl", "div", "dist", "const", "taluk", "lekka", "workType"]);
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
    if (tr.classList.contains("scp-banner-row")) return;
    const cells = tr.children;
    stickyIndices.forEach(colIdx => {
      const cell = cells[colIdx];
      if (!cell || cell.colSpan > 1) return;
      cell.classList.add("sticky-col");
      cell.style.left = offsets[colIdx] + "px";
      if (colIdx === lastStickyIdx) cell.classList.add("sticky-col-edge");
    });
  });
}

// ================= DATA NORMALIZATION & FETCH =================
function applyLoadedData(data, options = {}) {
  const isSnapshot = Boolean(options.isSnapshot);
  if (!isSnapshot) {
    LIVE_DATA_RAW = data;
  }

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

  if (!isSnapshot && data.updatedAt) {
    CURRENT_UPDATED_AT = data.updatedAt;
    DISMISSED_UPDATED_AT = null;
    hideLiveUpdatePill();
  }

  GRANTS = data.grants || {};
  const updated = data.updatedAt ? new Date(data.updatedAt).toLocaleString("en-IN") : "Live";
  if (el("syncTime")) {
    el("syncTime").textContent = isSnapshot
      ? `Snapshot: ${options.label || ACTIVE_HISTORY_KEY} (${fmtInt(ALL_WORKS.length)} works)`
      : `Synced: ${updated} (${fmtInt(ALL_WORKS.length)} works)`;
  }

  populateBaseDropdowns();
  updateDependentDropdowns();
  renderDashboard();
}

async function loadData(forceSpinner = false) {
  if (forceSpinner) {
    localStorage.removeItem(CACHE_KEY);
    WORK_NAMES = null;
    ACTIVE_HISTORY_KEY = "LIVE";
    syncHistoryDropdownUI();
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

// ================= MULTI-SELECT DROPDOWN ENGINE =================
function getMultiOptionLabel(key, val) {
  if (key === "overdueRange") return OVERDUE_LABEL_MAP[val] || val;
  if (key === "woYear") {
    if (val === "ISSUED") return "Issued (Any Date)";
    if (val === "BLANK") return "Not Issued (Blank)";
  }
  return val;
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
      const arr = [...set].map(v => getMultiOptionLabel(key, v));
      trigger.textContent = arr.length <= 2 ? arr.join(", ") : `${arr.slice(0, 2).join(", ")} +${arr.length - 2}`;
      trigger.classList.add("active-filter");
    }
  }
}

function populateMultiSelect(key, items) {
  const wrap = el(MULTI_WRAPPER_IDS[key]);
  if (!wrap) return;
  const menu = wrap.querySelector(".ms-menu");
  if (!menu) return;

  const normalized = items.map(it =>
    typeof it === "string" ? { value: it, label: it } : it
  );
  const validSet = new Set(normalized.map(it => it.value));

  [...MULTI_SELECTED[key]].forEach(v => {
    if (!validSet.has(v)) MULTI_SELECTED[key].delete(v);
  });

  menu.innerHTML = "";

  // Add search box inside menu if list has >8 items
  let searchInput = null;
  if (normalized.length > 8) {
    searchInput = document.createElement("input");
    searchInput.type = "text";
    searchInput.className = "ms-search";
    searchInput.placeholder = "Search...";
    menu.appendChild(searchInput);
  }

  const allLabel = document.createElement("label");
  allLabel.className = "ms-option ms-option-all";
  const allCb = document.createElement("input");
  allCb.type = "checkbox";
  allCb.dataset.all = "true";
  allCb.checked = MULTI_SELECTED[key].size === 0;
  allCb.addEventListener("change", () => {
    MULTI_SELECTED[key].clear();
    syncMultiSelectUI(key);
    if (key === "div" || key === "dist" || key === "taluk") updateDependentDropdowns();
    COMPLETE_PAGE = 1;
    renderDashboard();
  });
  allLabel.appendChild(allCb);
  allLabel.appendChild(document.createTextNode("ALL"));
  menu.appendChild(allLabel);

  const optionLabels = [];
  normalized.forEach(({ value, label }) => {
    const lbl = document.createElement("label");
    lbl.className = "ms-option";
    lbl.dataset.searchText = label.toLowerCase();
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.value = value;
    cb.checked = MULTI_SELECTED[key].has(value);
    cb.addEventListener("change", () => {
      if (cb.checked) MULTI_SELECTED[key].add(value);
      else MULTI_SELECTED[key].delete(value);
      syncMultiSelectUI(key);
      if (key === "div" || key === "dist" || key === "taluk") updateDependentDropdowns();
      COMPLETE_PAGE = 1;
      renderDashboard();
    });
    lbl.appendChild(cb);
    lbl.appendChild(document.createTextNode(label));
    menu.appendChild(lbl);
    optionLabels.push(lbl);
  });

  if (searchInput) {
    searchInput.addEventListener("input", () => {
      const q = searchInput.value.trim().toLowerCase();
      optionLabels.forEach(lbl => {
        lbl.style.display = !q || lbl.dataset.searchText.includes(q) ? "flex" : "none";
      });
    });
  }

  syncMultiSelectUI(key);
}

function populateBaseDropdowns() {
  const divs = [...new Set(ALL_WORKS.map(w => w[IX.DIV]).filter(Boolean))].sort();
  const lekkas = sortByHoaOrder([...new Set(ALL_WORKS.map(w => w[IX.LEKKA]).filter(Boolean))]);
  const goFYs = [...new Set(ALL_WORKS.map(w => getFinancialYear(w[IX.GO_DATE])).filter(Boolean))].sort().reverse();
  const woFYs = [...new Set(ALL_WORKS.map(w => getFinancialYear(w[IX.WO_DATE])).filter(Boolean))].sort().reverse();

  populateMultiSelect("status", STATUS_OPTIONS);
  populateMultiSelect("lekka", lekkas);
  populateMultiSelect("div", divs);
  populateMultiSelect("overdueRange", OVERDUE_OPTIONS);
  populateMultiSelect("goRange", goFYs);
  populateMultiSelect("woYear", [
    { value: "ISSUED", label: "Issued (Any Date)" },
    { value: "BLANK", label: "Not Issued (Blank)" },
    ...woFYs.map(fy => ({ value: fy, label: fy }))
  ]);
}

// Cascading Multi-Select: Division -> District -> Taluk -> Constituency
function updateDependentDropdowns() {
  const byDiv = MULTI_SELECTED.div.size === 0
    ? ALL_WORKS
    : ALL_WORKS.filter(w => MULTI_SELECTED.div.has(w[IX.DIV]));
  const dists = [...new Set(byDiv.map(w => w[IX.DIST]).filter(Boolean))].sort();
  populateMultiSelect("dist", dists);

  const byDist = MULTI_SELECTED.dist.size === 0
    ? byDiv
    : byDiv.filter(w => MULTI_SELECTED.dist.has(w[IX.DIST]));
  const taluks = [...new Set(byDist.map(w => w[IX.TALUK]).filter(Boolean))].sort();
  populateMultiSelect("taluk", taluks);

  const byTaluk = MULTI_SELECTED.taluk.size === 0
    ? byDist
    : byDist.filter(w => MULTI_SELECTED.taluk.has(w[IX.TALUK]));
  const constis = [...new Set(byTaluk.map(w => w[IX.CONST]).filter(Boolean))].sort();
  populateMultiSelect("consti", constis);
}

// ================= FILTERING ENGINE =================
function getFilteredWorks() {
  const today = new Date();
  const fSF = fSFEl?.value || "ALL";

  const parseBound = (raw, defaultOp) => {
    const m = String(raw || "").trim().match(/^(>=|<=|>|<)?\s*(\d+(?:\.\d+)?)$/);
    if (!m) return null;
    return { op: m[1] || defaultOp, val: parseFloat(m[2]) };
  };
  const minBound = parseBound(estMinEl?.value, ">=");
  const maxBound = parseBound(estMaxEl?.value, "<");

  return ALL_WORKS.filter(w => {
    if (fSF !== "ALL" && w[IX.SF] !== fSF) return false;
    if (MULTI_SELECTED.status.size > 0 && !MULTI_SELECTED.status.has(w[IX.STATUS])) return false;
    if (MULTI_SELECTED.lekka.size > 0 && !MULTI_SELECTED.lekka.has(w[IX.LEKKA])) return false;
    if (MULTI_SELECTED.div.size > 0 && !MULTI_SELECTED.div.has(w[IX.DIV])) return false;
    if (MULTI_SELECTED.dist.size > 0 && !MULTI_SELECTED.dist.has(w[IX.DIST])) return false;
    if (MULTI_SELECTED.taluk.size > 0 && !MULTI_SELECTED.taluk.has(w[IX.TALUK])) return false;
    if (MULTI_SELECTED.consti.size > 0 && !MULTI_SELECTED.consti.has(w[IX.CONST])) return false;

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

    // Overdue Toggle or Multi-Select Overdue Years
    if (OVERDUE_TOGGLE || MULTI_SELECTED.overdueRange.size > 0) {
      if (!isWorkOverdue(w, today)) return false;
      if (MULTI_SELECTED.overdueRange.size > 0 && !MULTI_SELECTED.overdueRange.has("OVERDUE_ANY")) {
        const yrs = yearsBetween(parseIsoDate(w[IX.DUE_DATE]), today);
        let matchedAny = false;
        for (const rng of MULTI_SELECTED.overdueRange) {
          if (rng === "0-1" && yrs < 1) matchedAny = true;
          if (rng === "1-2" && yrs >= 1 && yrs < 2) matchedAny = true;
          if (rng === "2-3" && yrs >= 2 && yrs < 3) matchedAny = true;
          if (rng === "3+"  && yrs >= 3) matchedAny = true;
          if (rng === "3-5" && yrs >= 3 && yrs < 5) matchedAny = true;
          if (rng === "5+"  && yrs >= 5) matchedAny = true;
        }
        if (!matchedAny) return false;
      }
    }

    // GO Date FY Multi-Select
    if (MULTI_SELECTED.goRange.size > 0) {
      if (!MULTI_SELECTED.goRange.has(getFinancialYear(w[IX.GO_DATE]))) return false;
    }

    // Work Order Date FY Multi-Select
    if (MULTI_SELECTED.woYear.size > 0) {
      const woStr = w[IX.WO_DATE] || "";
      const woFY = getFinancialYear(woStr);
      let woMatched = false;
      for (const opt of MULTI_SELECTED.woYear) {
        if (opt === "ISSUED" && woStr) woMatched = true;
        else if (opt === "BLANK" && !woStr) woMatched = true;
        else if (opt === woFY && woFY) woMatched = true;
      }
      if (!woMatched) return false;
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

  if (fSFEl) {
    const isActive = fSFEl.value !== "ALL";
    fSFEl.classList.toggle("active-filter", isActive);
    if (isActive) activeTags.push(fSFEl.options[fSFEl.selectedIndex].text);
  }

  MULTI_KEYS.forEach(k => {
    if (MULTI_SELECTED[k].size > 0) {
      const labels = [...MULTI_SELECTED[k]].map(v => getMultiOptionLabel(k, v));
      activeTags.push(labels.length <= 2 ? labels.join(", ") : `${labels.slice(0, 2).join(", ")} +${labels.length - 2}`);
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
  if (ACTIVE_HISTORY_KEY !== "LIVE") {
    const snapLbl = HISTORY_INDEX[ACTIVE_HISTORY_KEY]?.label || ACTIVE_HISTORY_KEY;
    activeTags.unshift(`Past Date: ${snapLbl}`);
  }
  const label = activeTags.length ? activeTags.join(" • ") : "All Works";
  if (el("currentlyShowing")) el("currentlyShowing").textContent = label;
  if (el("printSubtitle")) {
    el("printSubtitle").textContent = `2026-27ನೇ ಸಾಲಿನ ಮುಂದುವರೆದ ಹಾಗೂ ಹೊಸ ಕಾಮಗಾರಿಗಳ ಪ್ರಗತಿ ವರದಿ — ${label}`;
  }
}

// ================= DYNAMIC ROW BUILDER (RESPECTS HIDDEN COLUMNS & ROWSPAN MERGES) =================
function buildRowHtml(visibleCols, rowObj, grantRowSpan = 1, skipGrant = false) {
  return visibleCols.map(col => {
    if (col.key === "grant") {
      if (skipGrant) return "";
      if (grantRowSpan > 1) {
        return `<td class="${col.cls || ""} merged-grant-cell" rowspan="${grantRowSpan}">${rowObj.html[col.key] ?? ""}</td>`;
      }
    }
    return `<td class="${col.cls || ""}">${rowObj.html[col.key] ?? ""}</td>`;
  }).join("");
}

function buildRowExport(visibleCols, rowObj, skipGrant = false) {
  return visibleCols.map(col => {
    if (col.key === "grant" && skipGrant) return "";
    return rowObj.exp[col.key] ?? "";
  });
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

function makeSummaryTextMap(visibleCols, divText, summaryLabel) {
  const keys = visibleCols.map(c => c.key);
  const map = { sl: "", div: divText, dist: "-", const: "-", taluk: "-", lekka: "", workType: "" };

  if (keys.includes("workType")) {
    map.workType = summaryLabel;
  } else if (keys.includes("lekka")) {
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

// Appends a block of data rows and vertically merges consecutive Combined SCP / Combined TSP Grant cells (Pic 2)
function appendBlockRowsWithGrantMerge(blockRows, visibleCols, tbody) {
  const hasGrantCol = visibleCols.some(c => c.key === "grant");
  let i = 0;

  while (i < blockRows.length) {
    const curr = blockRows[i];
    let span = 1;

    if (hasGrantCol && curr.mergeGroup) {
      while (i + span < blockRows.length && blockRows[i + span].mergeGroup === curr.mergeGroup) {
        span++;
      }
    }

    const startExportIdx = LAST_EXPORT_ROWS.length;

    for (let k = 0; k < span; k++) {
      const item = blockRows[i + k];
      const isFirst = k === 0;
      const grantRowSpan = isFirst ? span : 0;
      const skipGrant = !isFirst;

      const tr = document.createElement("tr");
      tr.className = "data-row";
      tr.innerHTML = buildRowHtml(visibleCols, item.rowObj, grantRowSpan, skipGrant);
      if (item.works && item.works.length > 0) {
        tr.addEventListener("click", () => openWorkModal(item.modalTitle, item.works));
      }
      tbody.appendChild(tr);

      LAST_EXPORT_ROWS.push(buildRowExport(visibleCols, item.rowObj, skipGrant));
      LAST_EXPORT_ROW_TYPES.push("data");
    }

    if (hasGrantCol && span > 1) {
      LAST_EXPORT_MERGES.push({
        start: startExportIdx,
        end: startExportIdx + span - 1,
        colKey: "grant"
      });
    }

    i += span;
  }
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
    th.textContent = idx + 1;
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
  LAST_EXPORT_MERGES = [];

  if (VIEW_MODE === "complete") {
    el("completeBar")?.classList.remove("hidden");
    renderCompleteDetails(filtered, visibleCols);
    return;
  }
  el("completeBar")?.classList.add("hidden");

  if (VIEW_MODE === "scptsp") {
    renderScpTspAbstract(filtered, visibleCols);
    return;
  }

  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="${visibleCols.length}" style="padding:28px;color:#64748b;">ಆಯ್ಕೆ ಮಾಡಿದ ಫಿಲ್ಟರ್‌ಗಳಿಗೆ ಯಾವುದೇ ಕಾಮಗಾರಿಗಳು ಕಂಡುಬಂದಿಲ್ಲ.</td></tr>`;
    if (el("rowCountMeta")) el("rowCountMeta").textContent = "0 ಸಾಲುಗಳು";
    return;
  }

  let totalDataRows = 0;
  const grand = emptyBucket();

  // 1. TOP ZONE SUMMARY BLOCK ("ಉತ್ತರ ವಲಯ") — shown in ALL abstract modes when >1 division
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
    const zoneBlockRows = [];
    let zSl = 1;

    sortByHoaOrder([...zoneMap.keys()]).forEach(lek => {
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
        ? `${fmt(lekGrantSum)}\n${combinedTag}`
        : Number(fmt(lekGrantSum));

      const textMap = { sl: zSl, div: "ಉತ್ತರ ವಲಯ", dist: "-", const: "-", taluk: "-", lekka: lek };
      const rowObj = bucketToMaps(bucket, gHtml, gExp, textMap, textMap);

      zoneBlockRows.push({
        rowObj,
        works,
        modalTitle: `ಉತ್ತರ ವಲಯ — ${lek} (${works.length} ಕಾಮಗಾರಿಗಳು)`,
        mergeGroup: isCombined ? `ZONE_${gKey}` : null
      });
      zSl++;
    });

    appendBlockRowsWithGrantMerge(zoneBlockRows, visibleCols, tbody);

    const zSumText = makeSummaryTextMap(visibleCols, "ಉತ್ತರ ವಲಯ", "👉 ಉತ್ತರ ವಲಯ ಒಟ್ಟು");
    const zSumObj = bucketToMaps(zoneTotal, fmt(zoneTotal.grant), Number(fmt(zoneTotal.grant)), zSumText, zSumText);
    const zSub = document.createElement("tr");
    zSub.className = "subtotal-row zone-subtotal";
    zSub.innerHTML = buildRowHtml(visibleCols, zSumObj);
    tbody.appendChild(zSub);

    LAST_EXPORT_ROWS.push(buildRowExport(visibleCols, zSumObj));
    LAST_EXPORT_ROW_TYPES.push("zoneSub");
  }

  // 2. GROUP BY DIVISION FIRST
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
      const divBlockRows = [];
      let sl = 1;

      sortByHoaOrder([...lekMap.keys()]).forEach(lek => {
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
          ? `${fmt(gm.value)}\n${gm.combinedTag}`
          : Number(fmt(gm.value));

        const textMap = { sl, div, dist: "", const: "", taluk: "", lekka: lek };
        const rowObj = bucketToMaps(bucket, gHtml, gExp, textMap, textMap);

        divBlockRows.push({
          rowObj,
          works,
          modalTitle: `${div} — ${lek} (${works.length} ಕಾಮಗಾರಿಗಳು)`,
          mergeGroup: gm.combined ? `${div}_${gm.key}` : null
        });
        sl++;
        totalDataRows++;
      });

      appendBlockRowsWithGrantMerge(divBlockRows, visibleCols, tbody);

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
      // ----- JILLE WISE / MATHAKSHETHRA WISE / TALUK WISE MODE -----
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
        const subBlockRows = [];
        let sl = 1;

        sortByHoaOrder([...lMap.keys()]).forEach(lek => {
          const { bucket, works, consts } = lMap.get(lek);
          finalizeBucket(bucket);
          addBucket(subTotal, bucket, 0);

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
            ? `${fmt(gm.value)}\n${divGrantTag}`
            : 0;

          const distLabel = VIEW_MODE === "jille" ? subName : "";
          const constLabel = VIEW_MODE === "taluk" ? ([...consts].join(", ") || "—") : (VIEW_MODE === "mathakshethra" ? subName : "");
          const talLabel = VIEW_MODE === "taluk" ? subName : "";
          const textMap = { sl, div, dist: distLabel, const: constLabel, taluk: talLabel, lekka: lek };
          const rowObj = bucketToMaps(bucket, gHtml, gExp, textMap, textMap);

          subBlockRows.push({
            rowObj,
            works,
            modalTitle: `${div} / ${subName} — ${lek} (${works.length} ಕಾಮಗಾರಿಗಳು)`,
            mergeGroup: gm.combined ? `${div}_${subName}_${gm.key}` : null
          });
          sl++;
          totalDataRows++;
        });

        appendBlockRowsWithGrantMerge(subBlockRows, visibleCols, tbody);

        // Jille / Mathakshethra / Taluk Subtotal Row (Light Peach)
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

// ================= SCP - TSP ABSTRACT RENDERER (MATCHES PIC 3) =================
function renderScpTspAbstract(filtered, visibleCols) {
  const tbody = el("abstractBody");
  const tfoot = el("abstractFoot");

  const scpTspWorks = filtered.filter(w => classifyScpTsp(w[IX.LEKKA]) !== null);
  if (!scpTspWorks.length) {
    tbody.innerHTML = `<tr><td colspan="${visibleCols.length}" style="padding:28px;color:#64748b;">ಆಯ್ಕೆ ಮಾಡಿದ ಫಿಲ್ಟರ್‌ಗಳಿಗೆ ಯಾವುದೇ SCP / TSP ಕಾಮಗಾರಿಗಳು ಕಂಡುಬಂದಿಲ್ಲ.</td></tr>`;
    if (el("rowCountMeta")) el("rowCountMeta").textContent = "0 ಕಾಮಗಾರಿಗಳು";
    return;
  }

  const activeDivs = [...new Set(scpTspWorks.map(w => w[IX.DIV]))].sort();

  const SCHEMES = [
    {
      num: "1",
      key: "SCP",
      headTitle: "4702-ವಿಶೇಷ ಘಟಕ ಯೋಜನೆ",
      lekkaLabel: "ವಿಶೇಷ ಘಟಕ ಯೋಜನೆ",
      subTotalLabel: "ಒಟ್ಟಾರೆ (ವಿ.ಘ.ಯೋ)",
      combinedTag: "(Combined SCP)"
    },
    {
      num: "2",
      key: "TSP",
      headTitle: "4702-ಗಿರಿಜನ ಉಪಯೋಜನೆ",
      lekkaLabel: "ಗಿರಿಜನ ಉಪಯೋಜನೆ",
      subTotalLabel: "ಒಟ್ಟಾರೆ (ಗಿ.ಉ.ಯೋ)",
      combinedTag: "(Combined TSP)"
    }
  ];

  const WORK_TYPES = [
    { letter: "a", type: "BOREWELL", label: "ಬೋರ್‌ವೆಲ್" },
    { letter: "b", type: "CHECKDAM", label: "ಚೆಕ್‌ಡ್ಯಾಂ" },
    { letter: "c", type: "LIS",      label: "ಏತ ನೀರಾವರಿ" }
  ];

  function appendBannerRow(title) {
    const tr = document.createElement("tr");
    tr.className = "scp-banner-row";
    tr.innerHTML = `<td colspan="${visibleCols.length}">${title}</td>`;
    tbody.appendChild(tr);

    const rowIdx = LAST_EXPORT_ROWS.length;
    const expArr = Array(visibleCols.length).fill("");
    expArr[0] = title;
    LAST_EXPORT_ROWS.push(expArr);
    LAST_EXPORT_ROW_TYPES.push("banner");
    if (visibleCols.length > 1) {
      LAST_EXPORT_MERGES.push({ start: rowIdx, end: rowIdx, fullRow: true });
    }
  }

  function appendSchemeHeaderRow(num, headTitle) {
    const htmlMap = {};
    const expMap = {};
    visibleCols.forEach(c => { htmlMap[c.key] = ""; expMap[c.key] = ""; });
    htmlMap.sl = num;
    expMap.sl = num;

    const targetKey = visibleCols.some(c => c.key === "workType")
      ? "workType"
      : visibleCols.some(c => c.key === "lekka")
        ? "lekka"
        : visibleCols[0].key;
    htmlMap[targetKey] = headTitle;
    expMap[targetKey] = headTitle;

    const tr = document.createElement("tr");
    tr.className = "scp-group-head";
    tr.innerHTML = buildRowHtml(visibleCols, { html: htmlMap, exp: expMap });
    tbody.appendChild(tr);

    LAST_EXPORT_ROWS.push(buildRowExport(visibleCols, { html: htmlMap, exp: expMap }));
    LAST_EXPORT_ROW_TYPES.push("groupHead");
  }

  function renderScpTspUnitBlock(unitName, unitWorks, divsForGrant, totalLabel, isZone) {
    const unitGrand = emptyBucket();

    SCHEMES.forEach(sc => {
      appendSchemeHeaderRow(sc.num, sc.headTitle);

      let schemeGrant = 0;
      divsForGrant.forEach(d => {
        schemeGrant += Number((GRANTS[d] || {})[sc.key] || 0);
      });

      const schemeTotal = emptyBucket();
      const gHtml = `${fmt(schemeGrant)}<span class="grant-combined">${sc.combinedTag}</span>`;
      const gExp = `${fmt(schemeGrant)}\n${sc.combinedTag}`;
      const blockRows = [];

      WORK_TYPES.forEach(wt => {
        const matched = unitWorks.filter(w => {
          const info = classifyScpTsp(w[IX.LEKKA]);
          return info && info.scheme === sc.key && info.type === wt.type;
        });
        const bucket = emptyBucket();
        matched.forEach(w => addWorkToBucket(bucket, w));
        finalizeBucket(bucket);
        addBucket(schemeTotal, bucket, 0);

        const textMap = {
          sl: wt.letter,
          div: unitName,
          lekka: sc.lekkaLabel,
          workType: wt.label
        };
        const rowObj = bucketToMaps(bucket, gHtml, gExp, textMap, textMap);

        blockRows.push({
          rowObj,
          works: matched,
          modalTitle: `${unitName} — ${sc.lekkaLabel} (${wt.label}) — ${matched.length} ಕಾಮಗಾರಿಗಳು`,
          mergeGroup: `${unitName}_${sc.key}`
        });
      });

      appendBlockRowsWithGrantMerge(blockRows, visibleCols, tbody);

      schemeTotal.grant = schemeGrant;
      addBucket(unitGrand, schemeTotal, schemeGrant);

      // Category Subtotal Row: ಒಟ್ಟಾರೆ (ವಿ.ಘ.ಯೋ) / ಒಟ್ಟಾರೆ (ಗಿ.ಉ.ಯೋ)
      const catText = makeSummaryTextMap(visibleCols, "", sc.subTotalLabel);
      const catObj = bucketToMaps(schemeTotal, fmt(schemeGrant), Number(fmt(schemeGrant)), catText, catText);
      const catTr = document.createElement("tr");
      catTr.className = "scp-cat-sub";
      catTr.innerHTML = buildRowHtml(visibleCols, catObj);
      tbody.appendChild(catTr);

      LAST_EXPORT_ROWS.push(buildRowExport(visibleCols, catObj));
      LAST_EXPORT_ROW_TYPES.push("catSub");
    });

    // Unit Total Row (Warm Peach): ಸಣ್ಣ ನೀರಾವರಿ (ಉ) ಒಟ್ಟು / <Division> ಒಟ್ಟು
    const totText = makeSummaryTextMap(visibleCols, "", totalLabel);
    const totObj = bucketToMaps(unitGrand, fmt(unitGrand.grant), Number(fmt(unitGrand.grant)), totText, totText);
    const totTr = document.createElement("tr");
    totTr.className = isZone ? "subtotal-row zone-subtotal" : "subtotal-row";
    totTr.innerHTML = buildRowHtml(visibleCols, totObj);
    tbody.appendChild(totTr);

    LAST_EXPORT_ROWS.push(buildRowExport(visibleCols, totObj));
    LAST_EXPORT_ROW_TYPES.push(isZone ? "zoneSub" : "sub");

    return unitGrand;
  }

  // 1. Top Zone Summary Block (when >1 division)
  if (activeDivs.length > 1) {
    appendBannerRow("ಸಣ್ಣ ನೀರಾವರಿ (ಉ) ವಲಯ");
    renderScpTspUnitBlock("ಉತ್ತರ ವಲಯ", scpTspWorks, activeDivs, "ಸಣ್ಣ ನೀರಾವರಿ (ಉ) ಒಟ್ಟು", true);
  }

  // 2. Division-wise Section
  appendBannerRow("ವಿಭಾಗವಾರು");
  const grand = emptyBucket();
  activeDivs.forEach(div => {
    const divWorks = scpTspWorks.filter(w => w[IX.DIV] === div);
    const divTotal = renderScpTspUnitBlock(div, divWorks, [div], `${div} ಒಟ್ಟು`, false);
    addBucket(grand, divTotal, divTotal.grant);
  });

  // 3. Sticky Footer Grand Total
  const grandText = makeSummaryTextMap(visibleCols, "ಉತ್ತರ ವಲಯ", "ಒಟ್ಟು (GRAND TOTAL)");
  const grandObj = bucketToMaps(grand, fmt(grand.grant), Number(fmt(grand.grant)), grandText, grandText);
  const gTr = document.createElement("tr");
  gTr.className = "grand-row";
  gTr.innerHTML = buildRowHtml(visibleCols, grandObj);
  tfoot.appendChild(gTr);

  LAST_EXPORT_ROWS.push(buildRowExport(visibleCols, grandObj));
  LAST_EXPORT_ROW_TYPES.push("grand");

  if (el("rowCountMeta")) {
    el("rowCountMeta").textContent = `${activeDivs.length} ವಿಭಾಗಗಳು • ${fmtInt(grand.totCnt)} SCP/TSP ಕಾಮಗಾರಿಗಳು`;
  }

  requestAnimationFrame(syncStickyLeftOffsets);
}

// ================= COMPLETE DETAILS RENDERER (ALL 33 COLUMNS) =================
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

  const q = COMPLETE_SEARCH.trim().toLowerCase();
  const today = new Date();
  const searched = !q ? filtered : filtered.filter(w => {
    const d = getWorkDetail(w);
    const hay = `${w[IX.DIV]} ${w[IX.DIST]} ${w[IX.TALUK]} ${w[IX.CONST]} ${w[IX.LEKKA]} ${w[IX.STATUS]} ${d[0] || ""} ${d[2] || ""} ${d[3] || ""} ${d[5] || ""} ${d[9] || ""}`.toLowerCase();
    return hay.includes(q);
  });

  // Sort Division-wise first, then District -> Taluk -> Constituency -> Work Name
  const list = [...searched].sort((a, b) => {
    const divCmp = String(a[IX.DIV] || "").localeCompare(String(b[IX.DIV] || ""), "kn");
    if (divCmp !== 0) return divCmp;

    const distCmp = String(a[IX.DIST] || "").localeCompare(String(b[IX.DIST] || ""), "kn");
    if (distCmp !== 0) return distCmp;

    const talukCmp = String(a[IX.TALUK] || "").localeCompare(String(b[IX.TALUK] || ""), "kn");
    if (talukCmp !== 0) return talukCmp;

    const constCmp = String(a[IX.CONST] || "").localeCompare(String(b[IX.CONST] || ""), "kn");
    if (constCmp !== 0) return constCmp;

    return String(getWorkDetail(a)[0] || "").localeCompare(String(getWorkDetail(b)[0] || ""), "kn");
  });

  if (!list.length) {
    tbody.innerHTML = `<tr><td colspan="${visibleCols.length}" style="padding:28px;color:#64748b;">ಆಯ್ಕೆ ಮಾಡಿದ ಫಿಲ್ಟರ್‌ಗಳಿಗೆ ಯಾವುದೇ ಕಾಮಗಾರಿಗಳು ಕಂಡುಬಂದಿಲ್ಲ.</td></tr>`;
    if (el("rowCountMeta")) el("rowCountMeta").textContent = "0 ಕಾಮಗಾರಿಗಳು";
    if (el("pageInfo")) el("pageInfo").textContent = "Page 0 / 0";
    return;
  }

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
      ...(() => {
        const ov = getOverdueMetrics(w, today);
        return { overdueYrs: ov.years, overdueDays: ov.days };
      })(),
      status: w[IX.STATUS] || "-",
      stage: d[9] || "-",
      cc: d[10] || "-",
      appYear: d[11] || "-"
    };

    LAST_EXPORT_ROWS.push(visibleCols.map(c => rowMap[c.key] ?? ""));
    LAST_EXPORT_ROW_TYPES.push("data");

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

  const totMap = {
    sl: "", div: "ಒಟ್ಟು", dist: "-", taluk: "-", const: "-", lekka: `${fmtInt(totalCount)} ಕಾಮಗಾರಿಗಳು`,
    workName: "ಒಟ್ಟು (GRAND TOTAL)", sf: "",
    est: Number(fmt(totals.est)), ayacut: Number(fmt(totals.ayacut)),
    goNo: "", goDate: "", tsNo: "", tsDate: "",
    cont: Number(fmt(totals.cont)), contractor: "",
    rev: Number(fmt(totals.rev)), period: "", woDate: "", startDate: "", dueDate: "", compDate: "",
    mar26: Number(fmt(totals.mar26)), exp2627: Number(fmt(totals.exp2627)),
    totExp: Number(fmt(totals.totExp)), pendBill: Number(fmt(totals.pendBill)), bal: Number(fmt(totals.bal)),
    status: "", overdueYrs: "-", overdueDays: "-", stage: "", cc: "", appYear: ""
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
    const res = await fetch(`${FIREBASE_DB_URL.replace(/\/$/, "")}${NAMES_PATH}?t=${Date.now()}`, { cache: "no-store" });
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
      <td>${fmtDisplayDate(w[IX.GO_DATE])}</td>
      <td>${fmtDisplayDate(w[IX.WO_DATE])}</td>
      <td>${fmtDisplayDate(w[IX.DUE_DATE])}</td>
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

// ================= EXCEL & PDF DOWNLOAD (COLOURED + MERGED + VISIBLE COLUMNS) =================
function buildFormattedExcelWorkbook(customOrder = null) {
  if (!LAST_EXPORT_ROWS.length || !LAST_VISIBLE_COLS.length) {
    throw new Error("No table data available to export.");
  }
  if (typeof XLSX === "undefined") {
    throw new Error("Excel export library (XLSX) is not loaded.");
  }

  let cols = LAST_VISIBLE_COLS;
  let rows = LAST_EXPORT_ROWS;

  // Apply dragged column order if user reordered columns on the active tab
  if (Array.isArray(customOrder) && customOrder.length === cols.length) {
    cols = customOrder.map(i => LAST_VISIBLE_COLS[i]);
    rows = LAST_EXPORT_ROWS.map((r, rIdx) =>
      LAST_EXPORT_ROW_TYPES[rIdx] === "banner" ? r : customOrder.map(i => r[i])
    );
  }

  const colCount = cols.length;
  const amountColKeys = new Set([
    "est", "sEst", "fEst", "totEst", "cont", "rev", "grant",
    "mar26", "exp2627", "totExp", "pendBill", "bal"
  ]);

  const visibleHeaders = cols.map(c => {
    if (/CP\s*\/\s*CF\s*\/\s*P/i.test(c.label)) return "Progress Status";
    if (amountColKeys.has(c.key) && !/ರೂ\.\s*ಲಕ್ಷಗಳಲ್ಲಿ/.test(c.label)) {
      return `${c.label}\n(ರೂ.ಲಕ್ಷಗಳಲ್ಲಿ)`;
    }
    return c.label;
  });

  const colNums = cols.map((_, i) => i + 1);
  const modeLabel = VIEW_MODE === "division" ? "Division_Wise"
    : VIEW_MODE === "jille" ? "Jille_Wise"
    : VIEW_MODE === "mathakshethra" ? "Mathakshethra_Wise"
    : VIEW_MODE === "scptsp" ? "SCP_TSP_Abstract"
    : VIEW_MODE === "complete" ? "Complete_Details"
    : "Taluk_Wise";

  const titleRow = Array(colCount).fill("");
  titleRow[0] = "ಸಣ್ಣ ನೀರಾವರಿ ಮತ್ತು ಅಂತರ್ಜಲ ಅಭಿವೃದ್ಧಿ ಇಲಾಖೆ — ಉತ್ತರ ವಲಯ, ವಿಜಯಪುರ (2026-27)";

  const metaRow = Array(colCount).fill("");
  metaRow[0] = "View: " + modeLabel + " | Filter: " + (el("currentlyShowing")?.textContent || "All Works");
  metaRow[colCount - 1] = "(ರೂ. ಲಕ್ಷಗಳಲ್ಲಿ)";

  const sheetData = [titleRow, metaRow, visibleHeaders, colNums, ...rows];
  const ws = XLSX.utils.aoa_to_sheet(sheetData);

  const merges = [{ s: { r: 0, c: 0 }, e: { r: 0, c: colCount - 1 } }];
  const colIndexByKey = {};
  cols.forEach((col, idx) => { colIndexByKey[col.key] = idx; });

  LAST_EXPORT_MERGES.forEach(m => {
    if (m.fullRow) {
      merges.push({ s: { r: 4 + m.start, c: 0 }, e: { r: 4 + m.end, c: colCount - 1 } });
    } else if (colIndexByKey[m.colKey] !== undefined) {
      const cIdx = colIndexByKey[m.colKey];
      merges.push({ s: { r: 4 + m.start, c: cIdx }, e: { r: 4 + m.end, c: cIdx } });
    }
  });

  ws["!merges"] = merges;
  ws["!cols"] = cols.map(c => ({ wch: c.wch || 14 }));
  ws["!rows"] = [{ hpt: 24 }, { hpt: 18 }, { hpt: 48 }, { hpt: 20 }];

  const thinBorder = {
    top: { style: "thin", color: { rgb: "64748B" } },
    bottom: { style: "thin", color: { rgb: "64748B" } },
    left: { style: "thin", color: { rgb: "64748B" } },
    right: { style: "thin", color: { rgb: "64748B" } }
  };

  for (let r = 0; r < sheetData.length; r++) {
    const rowType = r >= 4 ? (LAST_EXPORT_ROW_TYPES[r - 4] || "data") : "";
    const isZoneSub   = rowType === "zoneSub";
    const isDivSub    = rowType === "divSub";
    const isSub       = rowType === "sub";
    const isGrand     = rowType === "grand";
    const isBanner    = rowType === "banner";
    const isGroupHead = rowType === "groupHead";
    const isCatSub    = rowType === "catSub";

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
        ws[addr].s = {
          fill: { fgColor: { rgb: "D6E6F5" } },
          font: { bold: true, sz: 10, color: { rgb: "000000" } },
          alignment: { horizontal: "center", vertical: "center", wrapText: true },
          border: thinBorder
        };
      } else if (r === 3) {
        ws[addr].s = {
          fill: { fgColor: { rgb: "F3D0DB" } },
          font: { bold: true, sz: 10, color: { rgb: "000000" } },
          alignment: { horizontal: "center", vertical: "center" },
          border: thinBorder
        };
      } else if (isBanner) {
        ws[addr].s = {
          fill: { fgColor: { rgb: "E8EEF6" } },
          font: { bold: true, sz: 11, color: { rgb: "0F172A" } },
          alignment: { horizontal: "left", vertical: "center" },
          border: thinBorder
        };
      } else if (isGroupHead) {
        ws[addr].s = {
          fill: { fgColor: { rgb: "FFFFFF" } },
          font: { bold: true, sz: 10, color: { rgb: "000000" } },
          alignment: { horizontal: "center", vertical: "center", wrapText: true },
          border: thinBorder
        };
      } else if (isCatSub) {
        ws[addr].s = {
          fill: { fgColor: { rgb: "F1F5F9" } },
          font: { bold: true, sz: 10, color: { rgb: "000000" } },
          alignment: { horizontal: "center", vertical: "center", wrapText: true },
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
        ws[addr].s = {
          fill: { fgColor: { rgb: "D99694" } },
          font: { bold: true, sz: 10, color: { rgb: "000000" } },
          alignment: { horizontal: "center", vertical: "center", wrapText: true },
          border: thinBorder
        };
      } else if (isZoneSub || isSub) {
        ws[addr].s = {
          fill: { fgColor: { rgb: isZoneSub ? "FAD8C3" : "FDE6D8" } },
          font: { bold: true, sz: 10, color: { rgb: "000000" } },
          alignment: { horizontal: "center", vertical: "center", wrapText: true },
          border: thinBorder
        };
      } else {
        ws[addr].s = {
          fill: { fgColor: { rgb: "FFFFFF" } },
          font: { bold: false, sz: 10, color: { rgb: "000000" } },
          alignment: { horizontal: "center", vertical: "center", wrapText: true },
          border: thinBorder
        };
      }

      const colKey = cols[c]?.key;
      if (r >= 4 && !isGrand && !isBanner && !isGroupHead && !isCatSub && !isSub && !isDivSub && !isZoneSub &&
          (colKey === "overdueYrs" || colKey === "overdueDays")) {
        ws[addr].s.fill = { fgColor: { rgb: "FFF6D6" } };
      }
      if (r >= 4 && !isGrand && !isBanner && (colKey === "workName" || colKey === "stage" || colKey === "contractor")) {
        ws[addr].s.alignment = { horizontal: "left", vertical: "center", wrapText: true };
      }
      if (r >= 4 && typeof ws[addr].v === "number" && amountColKeys.has(colKey)) {
        ws[addr].z = "0.00";
      }
    }
  }

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, modeLabel.slice(0, 31));
  const stamp = ACTIVE_HISTORY_KEY !== "LIVE" ? ACTIVE_HISTORY_KEY : new Date().toISOString().slice(0, 10);
  return { wb, fileName: `North_Zone_${modeLabel}_${stamp}` };
}

el("btnExcel")?.addEventListener("click", () => {
  if (!LAST_EXPORT_ROWS.length || !LAST_VISIBLE_COLS.length) return;
  let customOrder = null;
  try {
    const activeTab = document.querySelector(".view-btn.active");
    const tabKey = activeTab ? activeTab.textContent.trim() : VIEW_MODE;
    const saved = JSON.parse(localStorage.getItem("mi_north_col_orders_v1") || "{}");
    if (Array.isArray(saved[tabKey]) && saved[tabKey].length === LAST_VISIBLE_COLS.length) {
      customOrder = saved[tabKey];
    }
  } catch (e) {}
  const { wb, fileName } = buildFormattedExcelWorkbook(customOrder);
  XLSX.writeFile(wb, `${fileName}.xlsx`);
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

fSFEl?.addEventListener("change", () => {
  COMPLETE_PAGE = 1;
  renderDashboard();
});

let estDebounceTimer = null;
[estMinEl, estMaxEl].forEach(inp => {
  inp?.addEventListener("input", () => {
    COMPLETE_PAGE = 1;
    clearTimeout(estDebounceTimer);
    estDebounceTimer = setTimeout(renderDashboard, 200);
  });
});

el("btnOverdue")?.addEventListener("click", () => {
  OVERDUE_TOGGLE = !OVERDUE_TOGGLE;
  el("btnOverdue").classList.toggle("active", OVERDUE_TOGGLE);
  COMPLETE_PAGE = 1;
  renderDashboard();
});

el("btnReset")?.addEventListener("click", () => {
  if (fSFEl) fSFEl.value = "ALL";
  MULTI_KEYS.forEach(k => {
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
    COMPLETE_PAGE = 1;
    renderDashboard();
  });
});

el("btnRefresh")?.addEventListener("click", () => loadData(true));
window.addEventListener("resize", syncStickyLeftOffsets);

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
  if (loadingMsg) loadingMsg.textContent = "Google Sheet ನಿಂದ ಹೊಸ ದತ್ತಾಂಶವನ್ನು ಸಿಂಕ್ ಮಾಡಲಾಗುತ್ತಿದೆ... (5–10 ಸೆಕೆಂಡ್)";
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

// ================= LIVE UPDATE WATCHER (28-BYTE TIMESTAMP POLL) =================
let CURRENT_UPDATED_AT = null;
let DISMISSED_UPDATED_AT = null;
let LIVE_WATCHER_STARTED = false;

function showLiveUpdatePill(newTs) {
  const pill = el("liveUpdatePill");
  if (!pill || DISMISSED_UPDATED_AT === newTs) return;
  const tsText = new Date(newTs).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
  const msgEl = el("liveUpdateMsg");
  if (msgEl) msgEl.textContent = `ಹೊಸ ದತ್ತಾಂಶ ಲಭ್ಯವಿದೆ (${tsText})`;
  pill.dataset.pendingTs = newTs;
  pill.classList.remove("hidden");
}

function hideLiveUpdatePill() {
  el("liveUpdatePill")?.classList.add("hidden");
}

function startLiveSyncWatcher() {
  if (LIVE_WATCHER_STARTED) return;
  LIVE_WATCHER_STARTED = true;

  const pollUrlBase = `${FIREBASE_DB_URL.replace(/\/$/, "")}/north_zone/updatedAt.json`;

  setInterval(async () => {
    if (document.visibilityState !== "visible" || !CURRENT_UPDATED_AT) return;
    try {
      const res = await fetch(`${pollUrlBase}?t=${Date.now()}`, { cache: "no-store" });
      if (!res.ok) return;
      const remoteTs = await res.json();
      if (remoteTs && remoteTs !== CURRENT_UPDATED_AT) {
        showLiveUpdatePill(remoteTs);
      }
    } catch (e) {}
  }, 30000);
}

el("btnApplyLiveUpdate")?.addEventListener("click", () => {
  hideLiveUpdatePill();
  loadData(true);
});

el("btnDismissLiveUpdate")?.addEventListener("click", () => {
  const pill = el("liveUpdatePill");
  if (pill?.dataset.pendingTs) DISMISSED_UPDATED_AT = pill.dataset.pendingTs;
  hideLiveUpdatePill();
});

// ================= PAST DATE ABSTRACT (SMART DEDUP HISTORY ENGINE) =================
let LIVE_DATA_RAW = null;
let ACTIVE_HISTORY_KEY = "LIVE";
let HISTORY_INDEX = {};
const HISTORY_CACHE = new Map();

function getIstDateParts(date = new Date()) {
  const ist = new Date(date.getTime() + 5.5 * 60 * 60 * 1000);
  const yyyy = ist.getUTCFullYear();
  const mm = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(ist.getUTCDate()).padStart(2, "0");
  return {
    dateKey: `${yyyy}-${mm}-${dd}`,
    label: `${dd}/${mm}/${yyyy}`,
    hour: ist.getUTCHours(),
    minute: ist.getUTCMinutes()
  };
}

function formatSnapshotCaptured(isoStr) {
  if (!isoStr) return "";
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return "";
  const datePart = d.toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata" });
  const timePart = d.toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "numeric",
    minute: "2-digit",
    hour12: true
  }).toLowerCase();
  return `${datePart}, ${timePart}`;
}

function computeSnapshotSignature(liveData) {
  const str = JSON.stringify({ grants: liveData.grants || {}, works: liveData.works || [] });
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash) + str.charCodeAt(i);
    hash |= 0;
  }
  return `${(liveData.works || []).length}_${hash >>> 0}`;
}

function mountHistoryUi() {
  if (el("historyBar")) return;
  const table = el("abstractTable");
  if (!table || !table.parentElement) return;

  const parent = table.parentElement.parentElement;

  const bar = document.createElement("div");
  bar.id = "historyBar";
  bar.className = "history-bar no-print";
  bar.innerHTML = `
    <div class="history-picker-pill">
      <label for="historyDateSelect">Past Date Abstract</label>
      <select id="historyDateSelect">
        <option value="LIVE">Live (Current Data)</option>
      </select>
    </div>
    <button type="button" id="btnRestartSaving" class="btn-restart-saving" title="Clear old snapshots and save fresh snapshot">
      &#128274; Restart Saving
    </button>
  `;

  const banner = document.createElement("div");
  banner.id = "archiveBanner";
  banner.className = "archive-warning-banner hidden no-print";
  banner.setAttribute("role", "status");
  banner.innerHTML = `
    <div class="archive-banner-text" id="archiveBannerText"></div>
    <button type="button" id="btnReturnLive" class="btn-return-live">&#8592; Return to Live Data</button>
  `;

  parent.insertBefore(bar, table.parentElement);
  parent.insertBefore(banner, table.parentElement);

  el("historyDateSelect")?.addEventListener("change", e => {
    switchHistoryDate(e.target.value);
  });

  el("btnRestartSaving")?.addEventListener("click", () => {
    restartArchiveSaving();
  });

  el("btnReturnLive")?.addEventListener("click", () => {
    switchHistoryDate("LIVE");
  });
}

function syncHistoryDropdownUI() {
  const sel = el("historyDateSelect");
  const bar = el("historyBar");
  const banner = el("archiveBanner");
  const bannerText = el("archiveBannerText");
  if (!sel) return;

  const keys = Object.keys(HISTORY_INDEX || {}).sort().reverse();
  sel.innerHTML = `<option value="LIVE">Live (Current Data)</option>` +
    keys.map(k => {
      const item = HISTORY_INDEX[k] || {};
      const lbl = item.label || k.split("-").reverse().join("/");
      const suffix = item.noChanges ? "" : " (Saved snapshot)";
      return `<option value="${k}">${lbl}${suffix}</option>`;
    }).join("");

  sel.value = (ACTIVE_HISTORY_KEY !== "LIVE" && HISTORY_INDEX[ACTIVE_HISTORY_KEY])
    ? ACTIVE_HISTORY_KEY
    : "LIVE";

  const isSnap = sel.value !== "LIVE";
  bar?.classList.toggle("viewing-snapshot", isSnap);

  if (banner && bannerText) {
    if (isSnap) {
      const item = HISTORY_INDEX[sel.value] || {};
      const lbl = item.label || sel.value.split("-").reverse().join("/");
      const suffix = item.noChanges ? "" : " (Saved snapshot)";
      const captured = formatSnapshotCaptured(item.savedAt);
      const capturedPart = captured ? ` • Captured: ${captured}` : "";
      bannerText.innerHTML = `&#128230; Viewing Archived Abstract: <span class="archive-banner-date">${lbl}${suffix}</span>${capturedPart} (Live data is untouched)`;
      banner.classList.remove("hidden");
    } else {
      banner.classList.add("hidden");
    }
  }
}

async function loadHistoryIndex() {
  try {
    const url = `${FIREBASE_DB_URL.replace(/\/$/, "")}${HISTORY_BASE_PATH}/index.json?t=${Date.now()}`;
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    HISTORY_INDEX = (data && typeof data === "object") ? data : {};
    syncHistoryDropdownUI();
    await maybeAutoSaveNightlySnapshot();
  } catch (e) {
    console.warn("History index load skipped:", e);
  }
}

async function saveSnapshotToFirebase(liveData) {
  if (!liveData || !Array.isArray(liveData.works) || !liveData.works.length) {
    throw new Error("Live data is not loaded yet.");
  }
  const { dateKey, label } = getIstDateParts(new Date());
  const savedAt = new Date().toISOString();
  const base = `${FIREBASE_DB_URL.replace(/\/$/, "")}${HISTORY_BASE_PATH}`;
  const signature = computeSnapshotSignature(liveData);

  // Check latest existing snapshot — if data is unchanged, extend date range instead of duplicating
  const existingKeys = Object.keys(HISTORY_INDEX || {}).sort().reverse();
  const latestKey = existingKeys[0];
  const latestEntry = latestKey ? HISTORY_INDEX[latestKey] : null;

  if (latestEntry && latestEntry.signature === signature && latestKey !== dateKey) {
    const startLabel = latestEntry.startLabel || latestKey.split("-").reverse().join("/");
    const updatedIdx = {
      ...latestEntry,
      startLabel,
      endLabel: label,
      endDateKey: dateKey,
      label: `${startLabel} to ${label} (Same data / No edits)`,
      savedAt,
      noChanges: true
    };
    const idxRes = await fetch(`${base}/index/${latestKey}.json`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updatedIdx)
    });
    if (!idxRes.ok) throw new Error(`History index update failed (HTTP ${idxRes.status})`);

    HISTORY_INDEX[latestKey] = updatedIdx;
    syncHistoryDropdownUI();
    return updatedIdx;
  }

  const snapshotPayload = {
    dateKey,
    label,
    savedAt,
    updatedAt: liveData.updatedAt || savedAt,
    grants: liveData.grants || {},
    works: liveData.works
  };

  const snapRes = await fetch(`${base}/snapshots/${dateKey}.json`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(snapshotPayload)
  });
  if (!snapRes.ok) throw new Error(`Snapshot save failed (HTTP ${snapRes.status})`);

  const idxEntry = {
    dateKey,
    label,
    startLabel: label,
    savedAt,
    signature,
    worksCount: liveData.works.length,
    noChanges: false
  };
  const idxRes = await fetch(`${base}/index/${dateKey}.json`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(idxEntry)
  });
  if (!idxRes.ok) throw new Error(`History index update failed (HTTP ${idxRes.status})`);

  HISTORY_INDEX[dateKey] = idxEntry;
  HISTORY_CACHE.set(dateKey, snapshotPayload);
  syncHistoryDropdownUI();
  return idxEntry;
}

// Browser fallback: if opened after 9:30 PM IST and today's date isn't recorded yet
async function maybeAutoSaveNightlySnapshot() {
  if (!LIVE_DATA_RAW) return;
  const { dateKey, hour, minute } = getIstDateParts(new Date());
  const pastCutoff = hour > NIGHTLY_SNAPSHOT_HOUR_IST ||
    (hour === NIGHTLY_SNAPSHOT_HOUR_IST && minute >= NIGHTLY_SNAPSHOT_MIN_IST);

  const alreadyRecordedToday = Boolean(HISTORY_INDEX[dateKey]) ||
    Object.values(HISTORY_INDEX || {}).some(item => item && item.endDateKey === dateKey);

  if (!pastCutoff || alreadyRecordedToday) return;

  try {
    await saveSnapshotToFirebase(LIVE_DATA_RAW);
  } catch (e) {
    console.warn("Auto-snapshot fallback skipped:", e);
  }
}

async function switchHistoryDate(dateKey) {
  if (dateKey === "LIVE") {
    ACTIVE_HISTORY_KEY = "LIVE";
    syncHistoryDropdownUI();
    if (LIVE_DATA_RAW) {
      applyLoadedData(LIVE_DATA_RAW, { isSnapshot: false });
    } else {
      loadData(true);
    }
    return;
  }

  el("loadingOverlay")?.classList.remove("hidden");
  try {
    let snapData = HISTORY_CACHE.get(dateKey);
    if (!snapData) {
      const url = `${FIREBASE_DB_URL.replace(/\/$/, "")}${HISTORY_BASE_PATH}/snapshots/${dateKey}.json?t=${Date.now()}`;
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      snapData = await res.json();
      if (!snapData || !Array.isArray(snapData.works)) {
        throw new Error("Snapshot data not found.");
      }
      HISTORY_CACHE.set(dateKey, snapData);
    }

    ACTIVE_HISTORY_KEY = dateKey;
    const label = HISTORY_INDEX[dateKey]?.label || snapData.label || dateKey;
    syncHistoryDropdownUI();
    applyLoadedData(snapData, { isSnapshot: true, label });
  } catch (err) {
    console.error("Snapshot load error:", err);
    alert("Could not load snapshot: " + err.message);
    ACTIVE_HISTORY_KEY = "LIVE";
    syncHistoryDropdownUI();
  } finally {
    el("loadingOverlay")?.classList.add("hidden");
  }
}

async function restartArchiveSaving() {
  const pwd = prompt("Enter admin password to clear old snapshots and restart saving:");
  if (pwd === null) return;
  if (pwd !== ARCHIVE_RESTART_PASSWORD) {
    alert("Incorrect password.");
    return;
  }

  const ok = confirm("Clear all previous saved snapshots and save a fresh snapshot for today?");
  if (!ok) return;

  const btn = el("btnRestartSaving");
  if (btn) btn.disabled = true;

  try {
    const base = `${FIREBASE_DB_URL.replace(/\/$/, "")}${HISTORY_BASE_PATH}.json`;
    const delRes = await fetch(base, { method: "DELETE" });
    if (!delRes.ok) throw new Error(`Failed clearing history (HTTP ${delRes.status})`);

    HISTORY_INDEX = {};
    HISTORY_CACHE.clear();
    ACTIVE_HISTORY_KEY = "LIVE";

    if (LIVE_DATA_RAW) {
      const saved = await saveSnapshotToFirebase(LIVE_DATA_RAW);
      applyLoadedData(LIVE_DATA_RAW, { isSnapshot: false });
      alert(`History reset! Fresh snapshot saved for ${saved.label}.`);
    } else {
      syncHistoryDropdownUI();
      alert("History cleared. Next snapshot will save automatically at 9:30 PM IST.");
    }
  } catch (err) {
    console.error("Restart saving error:", err);
    alert("Restart Saving failed: " + err.message);
  } finally {
    if (btn) btn.disabled = false;
  }
}

// Start
mountHistoryUi();
loadData(false).then(() => loadHistoryIndex());
startLiveSyncWatcher();

// ================= ENHANCEMENTS: EMAIL SHARE (PDF & EXCEL), MOVABLE COLS, UNITS & PROGRESS STATUS =================
(function initNorthDashboardEnhancements() {
  const COL_ORDER_STORAGE_KEY = "mi_north_col_orders_v1";
  let savedColOrders = {};
  try {
    savedColOrders = JSON.parse(localStorage.getItem(COL_ORDER_STORAGE_KEY) || "{}") || {};
  } catch (e) {
    savedColOrders = {};
  }

  let tableObserver = null;
  let dragFromIdx = null;

  // --- Helpers ---
  function getActiveTabKey() {
    const activeTab = document.querySelector(".view-btn.active, .tab-btn.active, .view-tab.active");
    return activeTab ? activeTab.textContent.trim() : (typeof VIEW_MODE !== "undefined" ? VIEW_MODE : "default");
  }

  function getCleanHeaderText(th) {
    const clone = th.cloneNode(true);
    clone.querySelectorAll("button, .col-unit-sub, .col-drag-grip").forEach(n => n.remove());
    return clone.textContent.replace(/\s+/g, " ").trim();
  }

  function isProgressStatusHeader(text) {
    return /CP\s*\/\s*CF\s*\/\s*P/i.test(text);
  }

  function isAmountColumnHeader(text) {
    if (!text) return false;
    const t = text.toLowerCase();
    if (/ಸಂಖ್ಯೆ|ದಿನಾಂಕ|ಕ್ರ\.?ಸಂ|count|status|progress|date|sl\.?\s*no|cp\s*\/\s*cf/i.test(text)) {
      return false;
    }
    return /ಮೊತ್ತ|ಅನುದಾನ|ವೆಚ್ಚ|ಬಿಲ್|ಅಂದಾಜು|amount|grant|expenditure|exp\.|budget|cost|bill|estimate|lakhs/i.test(t);
  }

  function replaceHeaderLabelPreservingButtons(th, newLabel, tooltipText) {
    const preservedButtons = Array.from(th.querySelectorAll("button"));
    th.innerHTML = "";
    preservedButtons.forEach(btn => th.appendChild(btn));
    const span = document.createElement("span");
    span.className = "col-label-text";
    span.textContent = newLabel;
    th.appendChild(span);
    if (tooltipText) th.title = tooltipText;
  }

  function moveCell(row, fromIdx, toIdx) {
    if (!row || fromIdx === toIdx) return;
    const cells = row.cells;
    if (fromIdx < 0 || toIdx < 0 || fromIdx >= cells.length || toIdx >= cells.length) return;
    const moving = cells[fromIdx];
    const target = cells[toIdx];
    if (fromIdx < toIdx) {
      row.insertBefore(moving, target.nextSibling);
    } else {
      row.insertBefore(moving, target);
    }
  }

  function reorderRowByIndexList(row, order) {
    const origCells = Array.from(row.cells);
    if (origCells.length !== order.length) return;
    order.forEach(origIdx => {
      if (origCells[origIdx]) row.appendChild(origCells[origIdx]);
    });
  }

  function updateResetColsVisibility(tabKey, colCount) {
    const btn = document.getElementById("btnResetCols");
    if (!btn) return;
    const ord = savedColOrders[tabKey];
    const isCustom = Array.isArray(ord) && ord.length === colCount && ord.some((v, i) => v !== i);
    btn.classList.toggle("hidden", !isCustom);
  }

  // --- Core Table Enhancer ---
  function enhanceAbstractTable() {
    const table = document.getElementById("abstractTable");
    if (!table || !table.tHead || !table.tHead.rows.length) return;

    if (tableObserver) tableObserver.disconnect();

    try {
      const headerRow = table.tHead.rows[0];
      const headers = Array.from(headerRow.cells);
      const colCount = headers.length;
      if (!colCount) return;

      const tabKey = getActiveTabKey();

      headers.forEach((th, idx) => {
        if (th.dataset.origIdx === undefined) {
          th.dataset.origIdx = String(idx);
        }
      });

      // 1. Rename CP/CF/P/TBS/TP/ETS -> Progress Status & mark Amount headers with (ರೂ.ಲಕ್ಷಗಳಲ್ಲಿ)
      headers.forEach(th => {
        const cleanText = getCleanHeaderText(th);

        if (isProgressStatusHeader(cleanText)) {
          replaceHeaderLabelPreservingButtons(th, "Progress Status", "CP / CF / P / TBS / TP / ETS");
        } else if (isAmountColumnHeader(cleanText)) {
          if (!th.querySelector(".col-unit-sub") && !/ರೂ\.\s*ಲಕ್ಷಗಳಲ್ಲಿ/.test(th.textContent)) {
            const unitEl = document.createElement("span");
            unitEl.className = "col-unit-sub";
            unitEl.textContent = "(ರೂ.ಲಕ್ಷಗಳಲ್ಲಿ)";
            th.appendChild(unitEl);
          }
        }

        // Add subtle drag grip once
        if (!th.querySelector(".col-drag-grip")) {
          const grip = document.createElement("span");
          grip.className = "col-drag-grip no-print";
          grip.textContent = "⋮⋮";
          grip.title = "Drag to move column";
          const firstBtn = th.querySelector("button");
          if (firstBtn && firstBtn.nextSibling) {
            th.insertBefore(grip, firstBtn.nextSibling);
          } else {
            th.insertBefore(grip, th.firstChild);
          }
        }

        // Enable drag-and-drop
        th.setAttribute("draggable", "true");
        if (th.dataset.dragWired !== "1") {
          th.dataset.dragWired = "1";

          th.addEventListener("dragstart", e => {
            if (e.target && e.target.closest && e.target.closest("button")) {
              e.preventDefault();
              return;
            }
            dragFromIdx = Array.from(headerRow.cells).indexOf(th);
            th.classList.add("col-dragging");
            if (e.dataTransfer) {
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", String(dragFromIdx));
            }
          });

          th.addEventListener("dragover", e => {
            e.preventDefault();
            if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
            th.classList.add("col-drag-over");
          });

          th.addEventListener("dragleave", () => {
            th.classList.remove("col-drag-over");
          });

          th.addEventListener("drop", e => {
            e.preventDefault();
            th.classList.remove("col-drag-over");
            const toIdx = Array.from(headerRow.cells).indexOf(th);
            if (dragFromIdx === null || dragFromIdx === toIdx || toIdx < 0) return;

            if (tableObserver) tableObserver.disconnect();
            try {
              const curOrder = Array.from(headerRow.cells).map(c => Number(c.dataset.origIdx));
              const [moved] = curOrder.splice(dragFromIdx, 1);
              curOrder.splice(toIdx, 0, moved);

              moveCell(headerRow, dragFromIdx, toIdx);

              Array.from(table.tBodies).forEach(tb => {
                Array.from(tb.rows).forEach(tr => {
                  if (tr.cells.length === colCount) moveCell(tr, dragFromIdx, toIdx);
                });
              });
              if (table.tFoot) {
                Array.from(table.tFoot.rows).forEach(tr => {
                  if (tr.cells.length === colCount) moveCell(tr, dragFromIdx, toIdx);
                });
              }

              const activeKey = getActiveTabKey();
              savedColOrders[activeKey] = curOrder;
              try {
                localStorage.setItem(COL_ORDER_STORAGE_KEY, JSON.stringify(savedColOrders));
              } catch (err) {}
              updateResetColsVisibility(activeKey, colCount);
            } finally {
              reconnectObserver(table);
            }
          });

          th.addEventListener("dragend", () => {
            dragFromIdx = null;
            Array.from(headerRow.cells).forEach(c => {
              c.classList.remove("col-dragging", "col-drag-over");
            });
          });
        }
      });

      // 2. Re-apply saved column order for this tab if freshly rendered
      const savedOrder = savedColOrders[tabKey];
      const currentOrder = Array.from(headerRow.cells).map(c => Number(c.dataset.origIdx));
      const needsReorder = Array.isArray(savedOrder) &&
        savedOrder.length === colCount &&
        savedOrder.some((v, i) => currentOrder[i] !== v) &&
        currentOrder.every((v, i) => v === i);

      if (needsReorder) {
        reorderRowByIndexList(headerRow, savedOrder);
        Array.from(table.tBodies).forEach(tb => {
          Array.from(tb.rows).forEach(tr => {
            if (tr.cells.length === colCount) reorderRowByIndexList(tr, savedOrder);
          });
        });
        if (table.tFoot) {
          Array.from(table.tFoot.rows).forEach(tr => {
            if (tr.cells.length === colCount) reorderRowByIndexList(tr, savedOrder);
          });
        }
      }

      updateResetColsVisibility(tabKey, colCount);
    } finally {
      reconnectObserver(table);
    }
  }

  function reconnectObserver(table) {
    if (!tableObserver) {
      tableObserver = new MutationObserver(() => {
        enhanceAbstractTable();
      });
    }
    tableObserver.observe(table, { childList: true, subtree: true });
  }

  // --- Formatted A3 Landscape PDF Generator for Email ---
  function loadExternalScript(src) {
    return new Promise((resolve, reject) => {
      if (document.querySelector(`script[src="${src}"]`)) return resolve();
      const s = document.createElement("script");
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error("Could not load PDF library: " + src));
      document.head.appendChild(s);
    });
  }

  async function ensurePdfLibraries() {
    if (!window.html2canvas) {
      await loadExternalScript("https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js");
    }
    if (!window.jspdf || !window.jspdf.jsPDF) {
      await loadExternalScript("https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js");
    }
  }

  function cloneStyledRowForPdf(origTr) {
    const tr = document.createElement("tr");
    const rowStyle = window.getComputedStyle(origTr);
    const rowBg = rowStyle.backgroundColor;

    Array.from(origTr.cells).forEach(origCell => {
      const cs = window.getComputedStyle(origCell);
      if (cs.display === "none" || origCell.style.display === "none") return;

      const cell = document.createElement(origCell.tagName.toLowerCase());
      if (origCell.colSpan > 1) cell.colSpan = origCell.colSpan;
      if (origCell.rowSpan > 1) cell.rowSpan = origCell.rowSpan;

      const temp = origCell.cloneNode(true);
      temp.querySelectorAll("button, .col-drag-grip, .no-print").forEach(n => n.remove());
      cell.innerHTML = temp.innerHTML;

      const cellBg = (cs.backgroundColor && cs.backgroundColor !== "rgba(0, 0, 0, 0)" && cs.backgroundColor !== "transparent")
        ? cs.backgroundColor
        : (rowBg && rowBg !== "rgba(0, 0, 0, 0)" && rowBg !== "transparent" ? rowBg : "#ffffff");

      cell.style.backgroundColor = cellBg;
      cell.style.color = cs.color || "#0f172a";
      cell.style.fontWeight = cs.fontWeight || (cell.tagName === "TH" ? "700" : "400");
      cell.style.textAlign = cs.textAlign || (cell.tagName === "TH" ? "center" : "left");
      cell.style.border = "1px solid #94a3b8";
      cell.style.padding = cell.tagName === "TH" ? "5px 4px" : "4px 5px";
      cell.style.fontSize = "10.5px";
      cell.style.lineHeight = "1.25";
      cell.style.verticalAlign = "middle";
      tr.appendChild(cell);
    });

    return tr;
  }

  async function buildEmailPdfBase64({ title, subtitle, onProgress }) {
    const table = document.getElementById("abstractTable");
    if (!table) throw new Error("Abstract table not found.");

    await ensurePdfLibraries();

    const headRows = table.tHead ? Array.from(table.tHead.rows) : [];
    const expectedCols = headRows[0] ? headRows[0].cells.length : 0;
    const bodyRows = [];
    Array.from(table.tBodies).forEach(tb => {
      Array.from(tb.rows).forEach(tr => {
        if (window.getComputedStyle(tr).display !== "none") bodyRows.push(tr);
      });
    });
    const footRows = table.tFoot
      ? Array.from(table.tFoot.rows).filter(tr => window.getComputedStyle(tr).display !== "none")
      : [];

    if (!bodyRows.length && !footRows.length) {
      throw new Error("No visible rows to export.");
    }

    // Split rows across landscape pages without breaking merged SCP/TSP rowspan groups
    const FIRST_PAGE_ROWS = 26;
    const NEXT_PAGE_ROWS = 30;
    const chunks = [];
    let idx = 0;
    while (idx < bodyRows.length) {
      const limit = chunks.length === 0 ? FIRST_PAGE_ROWS : NEXT_PAGE_ROWS;
      let end = Math.min(idx + limit, bodyRows.length);
      while (end < bodyRows.length && end > idx) {
        const nextRow = bodyRows[end];
        const isBanner = nextRow.classList.contains("scp-banner-row");
        if (!isBanner && expectedCols > 0 && nextRow.cells.length < expectedCols) {
          end++;
        } else {
          break;
        }
      }
      chunks.push(bodyRows.slice(idx, end));
      idx = end;
    }
    if (!chunks.length) chunks.push([]);

    const totalPages = chunks.length;
    const { jsPDF } = window.jspdf;
    const generatedAt = new Date().toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true
    });

    async function renderPdfAtQuality(scaleVal, jpegQuality) {
      const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a3", compress: true });
      const pageW = pdf.internal.pageSize.getWidth();   // 420 mm
      const pageH = pdf.internal.pageSize.getHeight();  // 297 mm
      const margin = 7;
      const maxW = pageW - margin * 2;
      const maxH = pageH - margin * 2;

      const host = document.createElement("div");
      host.style.position = "fixed";
      host.style.left = "-99999px";
      host.style.top = "0";
      host.style.width = "1620px";
      host.style.background = "#ffffff";
      host.style.zIndex = "-1";
      document.body.appendChild(host);

      try {
        for (let p = 0; p < totalPages; p++) {
          if (onProgress) onProgress(`Creating PDF (${p + 1}/${totalPages})...`);

          const sheet = document.createElement("div");
          sheet.style.width = "1620px";
          sheet.style.padding = "14px 16px";
          sheet.style.boxSizing = "border-box";
          sheet.style.background = "#ffffff";
          sheet.style.fontFamily = "'Noto Sans Kannada', 'Tunga', Arial, sans-serif";
          sheet.style.color = "#0f172a";

          const headerDiv = document.createElement("div");
          if (p === 0) {
            headerDiv.innerHTML = `
              <div style="display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #1e3a8a;padding-bottom:8px;margin-bottom:10px;">
                <div>
                  <div style="font-size:18px;font-weight:700;color:#1e3a8a;">${title}</div>
                  <div style="font-size:12px;color:#475569;margin-top:2px;">${subtitle}</div>
                </div>
                <div style="text-align:right;font-size:11.5px;color:#334155;">
                  <div><strong>${window.getNorthAmountUnit ? window.getNorthAmountUnit().parensSpaced : "(ರೂ. ಲಕ್ಷಗಳಲ್ಲಿ)"}</strong></div>
                  <div>Generated: ${generatedAt}</div>
                </div>
              </div>
            `;
          } else {
            headerDiv.innerHTML = `
              <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #cbd5e1;padding-bottom:4px;margin-bottom:8px;font-size:11.5px;color:#475569;">
                <strong>${title} (Contd.)</strong>
                <span>${window.getNorthAmountUnit ? window.getNorthAmountUnit().parensSpaced : "(ರೂ. ಲಕ್ಷಗಳಲ್ಲಿ)"} • Page ${p + 1} of ${totalPages}</span>
              </div>
            `;
          }
          sheet.appendChild(headerDiv);

          const tbl = document.createElement("table");
          tbl.style.width = "100%";
          tbl.style.borderCollapse = "collapse";
          tbl.style.tableLayout = "auto";

          const thead = document.createElement("thead");
          headRows.forEach(hr => thead.appendChild(cloneStyledRowForPdf(hr)));
          tbl.appendChild(thead);

          const tbody = document.createElement("tbody");
          chunks[p].forEach(br => tbody.appendChild(cloneStyledRowForPdf(br)));
          if (p === totalPages - 1) {
            footRows.forEach(fr => tbody.appendChild(cloneStyledRowForPdf(fr)));
          }
          tbl.appendChild(tbody);
          sheet.appendChild(tbl);

          const footerDiv = document.createElement("div");
          footerDiv.style.display = "flex";
          footerDiv.style.justifyContent = "space-between";
          footerDiv.style.marginTop = "8px";
          footerDiv.style.fontSize = "10.5px";
          footerDiv.style.color = "#64748b";
          footerDiv.innerHTML = `<span>North Zone Abstract Dashboard</span><span>Page ${p + 1} of ${totalPages}</span>`;
          sheet.appendChild(footerDiv);

          host.innerHTML = "";
          host.appendChild(sheet);

          const canvas = await window.html2canvas(sheet, {
            scale: scaleVal,
            useCORS: true,
            backgroundColor: "#ffffff",
            logging: false
          });

          const imgData = canvas.toDataURL("image/jpeg", jpegQuality);
          const ratio = Math.min(maxW / canvas.width, maxH / canvas.height);
          const drawW = canvas.width * ratio;
          const drawH = canvas.height * ratio;

          if (p > 0) pdf.addPage("a3", "landscape");
          pdf.addImage(imgData, "JPEG", margin, margin, drawW, drawH, undefined, "FAST");
        }
      } finally {
        host.remove();
      }

      const dataUri = pdf.output("datauristring");
      return dataUri.split(",")[1] || "";
    }

    // Generate crisp PDF; auto-compress once if large so Vercel's 4.5 MB limit is never hit
    let base64 = await renderPdfAtQuality(1.35, 0.82);
    if (base64.length > 3800000) {
      if (onProgress) onProgress("Optimizing PDF size...");
      base64 = await renderPdfAtQuality(1.05, 0.65);
    }
    if (base64.length > 4100000) {
      throw new Error("PDF is too large to email (too many rows). Apply a Division or Status filter and try again.");
    }
    return base64;
  }

  // --- Mount Toolbar Buttons & Email Modal ---
  function mountToolbarControls() {
    const bar = document.getElementById("historyBar");
    if (!bar || document.getElementById("historyBarActions")) return;

    const actions = document.createElement("div");
    actions.id = "historyBarActions";
    actions.className = "history-bar-actions";
    actions.innerHTML = `
      <button type="button" id="btnResetCols" class="btn-reset-cols hidden" title="Restore original column order">&#8634; Reset Columns</button>
      <button type="button" id="btnShareEmail" class="btn-share-email" title="Email this report as formatted PDF or Excel">
        <svg class="share-email-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="2" y="4" width="20" height="16" rx="2"></rect>
          <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"></path>
        </svg>
        <span>Share as Email</span>
        <span class="share-email-tag">PDF / Excel</span>
      </button>
    `;
    bar.appendChild(actions);

    document.getElementById("btnResetCols")?.addEventListener("click", () => {
      const tabKey = getActiveTabKey();
      delete savedColOrders[tabKey];
      try {
        localStorage.setItem(COL_ORDER_STORAGE_KEY, JSON.stringify(savedColOrders));
      } catch (e) {}
      if (typeof renderDashboard === "function") {
        renderDashboard();
      } else {
        location.reload();
      }
    });

    // Email Modal
    if (!document.getElementById("shareEmailModal")) {
      const modal = document.createElement("div");
      modal.id = "shareEmailModal";
      modal.className = "email-modal-backdrop hidden no-print";
      modal.innerHTML = `
        <div class="email-modal-card" role="dialog" aria-modal="true" aria-labelledby="emailModalTitle">
          <div class="email-modal-header">
            <h3 id="emailModalTitle">&#9993; Share Abstract via Email</h3>
            <button type="button" id="btnCloseEmailModal" class="email-modal-close" aria-label="Close">&times;</button>
          </div>
          <form id="shareEmailForm">
            <div class="email-modal-body">
              <div class="email-field">
                <label>Attachment Format *</label>
                <div class="email-format-group">
                  <label class="email-format-opt">
                    <input type="radio" name="emailAttachFormat" value="pdf" checked />
                    <span>PDF (.pdf)</span>
                  </label>
                  <label class="email-format-opt">
                    <input type="radio" name="emailAttachFormat" value="xlsx" />
                    <span>Excel (.xlsx)</span>
                  </label>
                  <label class="email-format-opt">
                    <input type="radio" name="emailAttachFormat" value="both" />
                    <span>Both</span>
                  </label>
                </div>
              </div>
              <div class="email-field">
                <label for="emailFromInput">Your Email ID (Sender / Reply-To) *</label>
                <input type="email" id="emailFromInput" placeholder="ceminorthzone@gmail.com" required />
              </div>
              <div class="email-field">
                <label for="emailToInput">Send To Email ID (separate multiple with commas) *</label>
                <input type="text" id="emailToInput" placeholder="recipient@gmail.com" required />
              </div>
              <div class="email-field">
                <label for="emailSubjectInput">Subject</label>
                <input type="text" id="emailSubjectInput" />
              </div>
              <div class="email-field">
                <label for="emailNoteInput">Message (Optional)</label>
                <textarea id="emailNoteInput" rows="2" placeholder="Optional note to include in the email..."></textarea>
              </div>
              <label class="email-checkbox-row">
                <input type="checkbox" id="emailCcSelf" />
                <span>Send a copy (CC) to my email ID too</span>
              </label>
              <div id="emailStatusMsg" class="email-status-msg hidden"></div>
            </div>
            <div class="email-modal-footer">
              <button type="button" id="btnCancelEmail" class="btn-email-cancel">Cancel</button>
              <button type="submit" id="btnSendEmailSubmit" class="btn-email-send">Send Email</button>
            </div>
          </form>
        </div>
      `;
      document.body.appendChild(modal);

      const closeModal = () => modal.classList.add("hidden");
      document.getElementById("btnCloseEmailModal")?.addEventListener("click", closeModal);
      document.getElementById("btnCancelEmail")?.addEventListener("click", closeModal);
      modal.addEventListener("click", e => {
        if (e.target === modal) closeModal();
      });

      document.getElementById("btnShareEmail")?.addEventListener("click", () => {
        const tabName = getActiveTabKey();
        const snapTag = (typeof ACTIVE_HISTORY_KEY !== "undefined" && ACTIVE_HISTORY_KEY !== "LIVE")
          ? `Snapshot ${HISTORY_INDEX?.[ACTIVE_HISTORY_KEY]?.label || ACTIVE_HISTORY_KEY}`
          : "Live Data";
        const subjInput = document.getElementById("emailSubjectInput");
        if (subjInput) subjInput.value = `North Zone Abstract - ${tabName} (${snapTag})`;

        const fromInput = document.getElementById("emailFromInput");
        if (fromInput) fromInput.value = DEFAULT_SENDER_EMAIL;

        const statusEl = document.getElementById("emailStatusMsg");
        if (statusEl) {
          statusEl.className = "email-status-msg hidden";
          statusEl.textContent = "";
        }
        modal.classList.remove("hidden");
        document.getElementById("emailToInput")?.focus();
      });

      document.getElementById("shareEmailForm")?.addEventListener("submit", async e => {
        e.preventDefault();
        const sendBtn = document.getElementById("btnSendEmailSubmit");
        const statusEl = document.getElementById("emailStatusMsg");
        const fromEmail = (document.getElementById("emailFromInput")?.value || "").trim();
        const toEmail = (document.getElementById("emailToInput")?.value || "").trim();
        const subject = (document.getElementById("emailSubjectInput")?.value || "").trim();
        const note = (document.getElementById("emailNoteInput")?.value || "").trim();
        const ccSelf = Boolean(document.getElementById("emailCcSelf")?.checked);
        const formatChoice = document.querySelector('input[name="emailAttachFormat"]:checked')?.value || "pdf";

        sendBtn.disabled = true;
        sendBtn.textContent = "Preparing...";
        statusEl.className = "email-status-msg hidden";

        try {
          const tabName = getActiveTabKey();
          const isSnapshot = typeof ACTIVE_HISTORY_KEY !== "undefined" && ACTIVE_HISTORY_KEY !== "LIVE";
          const snapStamp = isSnapshot ? ACTIVE_HISTORY_KEY : new Date().toISOString().slice(0, 10);
          const snapLabel = isSnapshot
            ? `Archived Snapshot (${HISTORY_INDEX?.[ACTIVE_HISTORY_KEY]?.label || ACTIVE_HISTORY_KEY})`
            : "Live Data";
          const activeFilterText = el("currentlyShowing")?.textContent || "All Works";

          let pdfBase64 = "";
          let xlsxBase64 = "";

          if (formatChoice === "xlsx" || formatChoice === "both") {
            sendBtn.textContent = "Building Excel...";
            const customOrder = (Array.isArray(savedColOrders[tabName]) && savedColOrders[tabName].length === LAST_VISIBLE_COLS.length)
              ? savedColOrders[tabName]
              : null;
            const { wb } = buildFormattedExcelWorkbook(customOrder);
            xlsxBase64 = XLSX.write(wb, { bookType: "xlsx", type: "base64" });
          }

          if (formatChoice === "pdf" || formatChoice === "both") {
            pdfBase64 = await buildEmailPdfBase64({
              title: "ಸಣ್ಣ ನೀರಾವರಿ ಮತ್ತು ಅಂತರ್ಜಲ ಅಭಿವೃದ್ಧಿ ಇಲಾಖೆ — ಉತ್ತರ ವಲಯ, ವಿಜಯಪುರ (2026-27)",
              subtitle: `View: ${tabName} • ${snapLabel} • Filter: ${activeFilterText}`,
              onProgress: msg => { sendBtn.textContent = msg; }
            });
          }

          if ((pdfBase64.length + xlsxBase64.length) > 4200000) {
            throw new Error("Combined PDF + Excel attachment is too large. Send Excel (.xlsx) alone or filter by Division.");
          }

          sendBtn.textContent = "Sending Email...";

          const payload = {
            action: "shareEmail",
            fromEmail,
            toEmail,
            subject,
            note,
            ccSelf,
            filterSummary: `${tabName} | ${snapLabel} | ${activeFilterText}`,
            fileName: `North_Zone_${tabName}_${snapStamp}`,
            pdfBase64,
            xlsxBase64
          };

          const res = await fetch("/api/share-email", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          });

          const data = await res.json();
          if (!data || !data.ok) {
            throw new Error(data?.error || "Email could not be sent.");
          }

          const sentType = formatChoice === "both" ? "PDF & Excel" : (formatChoice === "xlsx" ? "Formatted Excel" : "Formatted PDF");
          statusEl.className = "email-status-msg ok";
          statusEl.textContent = `${sentType} emailed successfully to ${toEmail}!`;
          setTimeout(() => modal.classList.add("hidden"), 1800);
        } catch (err) {
          statusEl.className = "email-status-msg err";
          statusEl.textContent = "Failed: " + (err.message || err);
        } finally {
          sendBtn.disabled = false;
          sendBtn.textContent = "Send Email";
        }
      });
    }
  }

  // Boot once DOM & historyBar are ready
  setTimeout(() => {
    mountToolbarControls();
    enhanceAbstractTable();
  }, 150);
})();
// ================= AMOUNT UNIT CONVERTER (THOUSANDS / LAKHS / CRORES) =================
(function initAmountUnitConverter() {
  const UNIT_META = {
    thousands: {
      key: "thousands",
      factor: 100,
      parens: "(ರೂ.ಸಾವಿರಗಳಲ್ಲಿ)",
      parensSpaced: "(ರೂ. ಸಾವಿರಗಳಲ್ಲಿ)",
      knShort: "ಸಾವಿರ",
      enShort: "Thousands"
    },
    lakhs: {
      key: "lakhs",
      factor: 1,
      parens: "(ರೂ.ಲಕ್ಷಗಳಲ್ಲಿ)",
      parensSpaced: "(ರೂ. ಲಕ್ಷಗಳಲ್ಲಿ)",
      knShort: "ಲಕ್ಷ",
      enShort: "Lakhs"
    },
    crores: {
      key: "crores",
      factor: 0.01,
      parens: "(ರೂ.ಕೋಟಿಗಳಲ್ಲಿ)",
      parensSpaced: "(ರೂ. ಕೋಟಿಗಳಲ್ಲಿ)",
      knShort: "ಕೋಟಿ",
      enShort: "Crores"
    }
  };

  let activeUnit = "lakhs";
  let tableUnitObserver = null;
  let modalUnitObserver = null;
  const pageUnitNodes = [];

  function getUnitMeta() {
    return UNIT_META[activeUnit] || UNIT_META.lakhs;
  }

  window.getNorthAmountUnit = getUnitMeta;
  window.convertNorthAmount = val => Number(val || 0) * getUnitMeta().factor;

  function isAmountHeaderText(text) {
    if (!text) return false;
    const t = text.toLowerCase();
    if (/ಸಂಖ್ಯೆ|ದಿನಾಂಕ|ಕ್ರ\.?ಸಂ|ಅಚ್ಚುಕಟ್ಟು|ಕಾಲಾವಧಿ|ವರ್ಷ|count|status|progress|date|sl\.?\s*no|cp\s*\/\s*cf|overdue|certificate/i.test(text)) {
      return false;
    }
    return /ಮೊತ್ತ|ಅನುದಾನ|ವೆಚ್ಚ|ಬಿಲ್|ಅಂದಾಜು|amount|grant|expenditure|exp\.|budget|cost|bill|estimate|lakhs/i.test(t);
  }

  function getHeaderCleanText(th) {
    const clone = th.cloneNode(true);
    clone.querySelectorAll("button, .col-unit-sub, .col-drag-grip").forEach(n => n.remove());
    return clone.textContent.replace(/\s+/g, " ").trim();
  }

  // Rowspan-safe cell walker so merged Combined SCP/TSP grant rows never shift column indexes
  function forEachCellWithVisualCol(section, callback) {
    const spans = [];
    Array.from(section.rows).forEach(tr => {
      let visualCol = 0;
      Array.from(tr.cells).forEach(td => {
        while (spans[visualCol] > 0) visualCol++;
        const cs = td.colSpan || 1;
        const rs = td.rowSpan || 1;
        if (cs === 1) callback(td, visualCol, tr);
        if (rs > 1) {
          for (let c = 0; c < cs; c++) spans[visualCol + c] = rs;
        }
        visualCol += cs;
      });
      for (let c = 0; c < spans.length; c++) {
        if (spans[c] > 0) spans[c]--;
      }
    });
  }

  function convertAmountCell(td, meta) {
    if (!td || td.dataset.appliedUnit === meta.key) return;

    const walker = document.createTreeWalker(td, NodeFilter.SHOW_TEXT, null);
    let node;
    while ((node = walker.nextNode())) {
      // Skip sub-tag spans like "(Combined SCP)"
      if (node.parentElement && node.parentElement.classList.contains("grant-combined")) continue;
      const raw = node.nodeValue || "";
      const m = raw.match(/^(\s*)(-?[\d,]+(?:\.\d+)?)(\s*)$/);
      if (m) {
        if (td.dataset.rawLakhs === undefined) {
          td.dataset.rawLakhs = m[2].replace(/,/g, "");
        }
        const baseVal = parseFloat(td.dataset.rawLakhs);
        if (!isNaN(baseVal)) {
          const converted = (baseVal * meta.factor).toFixed(2);
          node.nodeValue = `${m[1]}${converted}${m[3]}`;
          td.dataset.appliedUnit = meta.key;
        }
        break;
      }
    }
  }

  function collectStaticUnitTextNodes() {
    if (pageUnitNodes.length) return;
    const table = document.getElementById("abstractTable");
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
    let node;
    while ((node = walker.nextNode())) {
      if (table && table.contains(node)) continue;
      if (/\(ರೂ\.\s*ಲಕ್ಷಗಳಲ್ಲಿ\)/.test(node.nodeValue || "")) {
        pageUnitNodes.push({
          node,
          template: node.nodeValue.replace(/\(ರೂ\.\s*ಲಕ್ಷಗಳಲ್ಲಿ\)/g, "__UNIT_PLACEHOLDER__")
        });
      }
    }
  }

  function syncStaticPageUnitBadges(meta) {
    collectStaticUnitTextNodes();
    pageUnitNodes.forEach(item => {
      const next = item.template.replace(/__UNIT_PLACEHOLDER__/g, meta.parensSpaced);
      if (item.node.nodeValue !== next) item.node.nodeValue = next;
    });
  }

  function applyUnitToTable() {
    const table = document.getElementById("abstractTable");
    if (!table || !table.tHead || !table.tHead.rows.length) return;

    const meta = getUnitMeta();
    if (tableUnitObserver) tableUnitObserver.disconnect();

    try {
      const headerCells = Array.from(table.tHead.rows[0].cells);
      const amountColIndices = new Set();

      headerCells.forEach((th, idx) => {
        const clean = getHeaderCleanText(th);
        if (!isAmountHeaderText(clean)) return;
        amountColIndices.add(idx);

        // Update sub-unit tag if present, or inline "(ರೂ.ಲಕ್ಷಗಳಲ್ಲಿ)" inside Complete Details' est header
        const subEl = th.querySelector(".col-unit-sub");
        if (subEl) {
          if (subEl.textContent !== meta.parens) subEl.textContent = meta.parens;
        } else {
          let replacedInline = false;
          const walker = document.createTreeWalker(th, NodeFilter.SHOW_TEXT, null);
          let tNode;
          while ((tNode = walker.nextNode())) {
            if (/\(ರೂ\.\s*(?:ಸಾವಿರಗಳಲ್ಲಿ|ಲಕ್ಷಗಳಲ್ಲಿ|ಕೋಟಿಗಳಲ್ಲಿ)\)/.test(tNode.nodeValue || "")) {
              const updated = tNode.nodeValue.replace(/\(ರೂ\.\s*(?:ಸಾವಿರಗಳಲ್ಲಿ|ಲಕ್ಷಗಳಲ್ಲಿ|ಕೋಟಿಗಳಲ್ಲಿ)\)/g, meta.parens);
              if (tNode.nodeValue !== updated) tNode.nodeValue = updated;
              replacedInline = true;
            }
          }
          if (!replacedInline) {
            const unitEl = document.createElement("span");
            unitEl.className = "col-unit-sub";
            unitEl.textContent = meta.parens;
            th.appendChild(unitEl);
          }
        }
      });

      Array.from(table.tBodies).forEach(tb => {
        forEachCellWithVisualCol(tb, (td, visualCol) => {
          if (amountColIndices.has(visualCol)) convertAmountCell(td, meta);
        });
      });

      if (table.tFoot) {
        forEachCellWithVisualCol(table.tFoot, (td, visualCol) => {
          if (amountColIndices.has(visualCol)) convertAmountCell(td, meta);
        });
      }

      syncStaticPageUnitBadges(meta);
    } finally {
      reconnectTableObserver(table);
    }
  }

  function applyUnitToModal() {
    const modalBody = document.getElementById("modalBody");
    if (!modalBody) return;
    const meta = getUnitMeta();
    // Modal columns: 6=EST, 7=REV, 8=Total Exp, 9=Balance
    const modalAmtCols = [6, 7, 8, 9];
    if (modalUnitObserver) modalUnitObserver.disconnect();
    try {
      Array.from(modalBody.rows).forEach(tr => {
        if (tr.cells.length < 10) return;
        modalAmtCols.forEach(idx => convertAmountCell(tr.cells[idx], meta));
      });
    } finally {
      if (modalUnitObserver) modalUnitObserver.observe(modalBody, { childList: true, subtree: true });
    }
  }

  function reconnectTableObserver(table) {
    if (!tableUnitObserver) {
      tableUnitObserver = new MutationObserver(() => {
        applyUnitToTable();
      });
    }
    tableUnitObserver.observe(table, { childList: true, subtree: true });
  }

  // Wrap Excel workbook builder so both "↓ Excel" and "Share as Email -> Excel" use the active unit
  function wrapExcelWorkbookBuilder() {
    if (typeof window.buildFormattedExcelWorkbook !== "function" || window.__excelUnitWrapped) return;
    const origBuilder = window.buildFormattedExcelWorkbook;
    window.__excelUnitWrapped = true;

    window.buildFormattedExcelWorkbook = function (customOrder = null) {
      const result = origBuilder(customOrder);
      const meta = getUnitMeta();
      if (!result || !result.wb || meta.key === "lakhs") return result;

      const sheetName = result.wb.SheetNames[0];
      const ws = result.wb.Sheets[sheetName];
      if (!ws || !ws["!ref"]) return result;

      const range = XLSX.utils.decode_range(ws["!ref"]);
      const amtCols = new Set();

      // Row 1: update unit metadata cell on top-right
      for (let c = range.s.c; c <= range.e.c; c++) {
        const metaCell = ws[XLSX.utils.encode_cell({ r: 1, c })];
        if (metaCell && typeof metaCell.v === "string" && /ರೂ\.\s*ಲಕ್ಷಗಳಲ್ಲಿ/.test(metaCell.v)) {
          metaCell.v = metaCell.v.replace(/\(ರೂ\.\s*ಲಕ್ಷಗಳಲ್ಲಿ\)/g, meta.parensSpaced);
        }
      }

      // Row 2: detect amount columns & update header unit labels
      for (let c = range.s.c; c <= range.e.c; c++) {
        const hCell = ws[XLSX.utils.encode_cell({ r: 2, c })];
        if (!hCell || typeof hCell.v !== "string") continue;
        if (isAmountHeaderText(hCell.v)) {
          amtCols.add(c);
          hCell.v = hCell.v.replace(/\(ರೂ\.\s*ಲಕ್ಷಗಳಲ್ಲಿ\)/g, meta.parens);
        }
      }

      // Row 4+: convert numeric values & Combined SCP/TSP grant strings
      for (let r = 4; r <= range.e.r; r++) {
        amtCols.forEach(c => {
          const cell = ws[XLSX.utils.encode_cell({ r, c })];
          if (!cell) return;
          if (typeof cell.v === "number") {
            cell.v = Number((cell.v * meta.factor).toFixed(2));
            cell.z = "0.00";
          } else if (typeof cell.v === "string") {
            const m = cell.v.match(/^(-?\d+(?:\.\d+)?)(\n[\s\S]+)$/);
            if (m) {
              const num = parseFloat(m[1]);
              if (!isNaN(num)) {
                cell.v = `${(num * meta.factor).toFixed(2)}${m[2]}`;
              }
            }
          }
        });
      }

      return {
        wb: result.wb,
        fileName: `${result.fileName}_${meta.enShort}`
      };
    };
  }

  function mountUnitPicker() {
    const bar = document.getElementById("historyBar");
    if (!bar || document.getElementById("amountUnitPicker")) return;

    const picker = document.createElement("div");
    picker.id = "amountUnitPicker";
    picker.className = "amount-unit-picker no-print";
    picker.setAttribute("role", "group");
    picker.setAttribute("aria-label", "Amount Unit Conversion");
    picker.innerHTML = `
      <span class="amount-unit-label">ಮೊತ್ತ:</span>
      <div class="amount-unit-pills">
        <button type="button" class="unit-pill-btn" data-unit="thousands" title="ರೂ. ಸಾವಿರಗಳಲ್ಲಿ (In Thousands)">ಸಾವಿರ (K)</button>
        <button type="button" class="unit-pill-btn active" data-unit="lakhs" title="ರೂ. ಲಕ್ಷಗಳಲ್ಲಿ (In Lakhs)">ಲಕ್ಷ (L)</button>
        <button type="button" class="unit-pill-btn" data-unit="crores" title="ರೂ. ಕೋಟಿಗಳಲ್ಲಿ (In Crores)">ಕೋಟಿ (Cr)</button>
      </div>
    `;

    const actions = document.getElementById("historyBarActions");
    if (actions && actions.parentElement === bar) {
      bar.insertBefore(picker, actions);
    } else {
      bar.appendChild(picker);
    }

    picker.querySelectorAll(".unit-pill-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const nextUnit = btn.dataset.unit;
        if (!UNIT_META[nextUnit] || nextUnit === activeUnit) return;
        activeUnit = nextUnit;

        picker.querySelectorAll(".unit-pill-btn").forEach(b => {
          b.classList.toggle("active", b.dataset.unit === activeUnit);
        });

        applyUnitToTable();
        applyUnitToModal();
        window.dispatchEvent(new CustomEvent("north-unit-changed", { detail: getUnitMeta() }));
      });
    });
  }

  setTimeout(() => {
    mountUnitPicker();
    wrapExcelWorkbookBuilder();
    applyUnitToTable();

    const modalBody = document.getElementById("modalBody");
    if (modalBody) {
      modalUnitObserver = new MutationObserver(() => applyUnitToModal());
      modalUnitObserver.observe(modalBody, { childList: true, subtree: true });
    }
  }, 200);
})();

// ================= EXECUTIVE KPI SUMMARY STRIP (KANNADA - COMPACT + UNIT-AWARE) =================
(function initExecutiveKpiStrip() {
  function mountKpiStrip() {
    if (document.getElementById("execKpiStrip")) return document.getElementById("execKpiStrip");
    const historyBar = document.getElementById("historyBar");
    if (!historyBar || !historyBar.parentElement) return null;

    const strip = document.createElement("div");
    strip.id = "execKpiStrip";
    strip.className = "exec-kpi-strip no-print";
    strip.innerHTML = `
      <div class="exec-kpi-card" style="--kpi-accent:#1d4ed8;">
        <div class="exec-kpi-label"><span>ಒಟ್ಟು ಕಾಮಗಾರಿಗಳು</span><span class="exec-kpi-pill" id="kpiCompPct">0% ಪೂರ್ಣ</span></div>
        <div class="exec-kpi-value" id="kpiTotalWorks">—</div>
        <div class="exec-kpi-sub" id="kpiWorksSplit">ಮುಂದುವರೆದ ಮತ್ತು ಹೊಸ</div>
      </div>
      <div class="exec-kpi-card" style="--kpi-accent:#0f766e;">
        <div class="exec-kpi-label"><span>ಪರಿಷ್ಕೃತ ಅಂದಾಜು ಮೊತ್ತ</span></div>
        <div class="exec-kpi-value"><span id="kpiRevCost">—</span><span class="exec-kpi-unit" data-kpi-unit>ಲಕ್ಷ</span></div>
        <div class="exec-kpi-sub" id="kpiOrigEst">ಮೂಲ ಅಂದಾಜು: —</div>
      </div>
      <div class="exec-kpi-card" style="--kpi-accent:#b45309;">
        <div class="exec-kpi-label"><span>2026-27 ಅನುದಾನ</span></div>
        <div class="exec-kpi-value"><span id="kpiGrant">—</span><span class="exec-kpi-unit" data-kpi-unit>ಲಕ್ಷ</span></div>
        <div class="exec-kpi-sub" id="kpiGrantSub">ಹಂಚಿಕೆಯಾದ ಅನುದಾನ</div>
      </div>
      <div class="exec-kpi-card" style="--kpi-accent:#15803d;">
        <div class="exec-kpi-label"><span>ಒಟ್ಟಾರೆ ವೆಚ್ಚ</span><span class="exec-kpi-pill good" id="kpiExpPct">0%</span></div>
        <div class="exec-kpi-value"><span id="kpiTotExp">—</span><span class="exec-kpi-unit" data-kpi-unit>ಲಕ್ಷ</span></div>
        <div class="exec-kpi-sub" id="kpiExpSplit">2026-27 ವೆಚ್ಚ: —</div>
      </div>
      <div class="exec-kpi-card" style="--kpi-accent:#b91c1c;">
        <div class="exec-kpi-label"><span>ಬಾಕಿ ಬಿಲ್ ಮೊತ್ತ</span><span class="exec-kpi-pill danger" id="kpiOverdueCnt">0 ಅವಧಿ ಮೀರಿದ</span></div>
        <div class="exec-kpi-value"><span id="kpiPendBill">—</span><span class="exec-kpi-unit" data-kpi-unit>ಲಕ್ಷ</span></div>
        <div class="exec-kpi-sub" id="kpiBalCost">ಬಾಕಿ ಮೊತ್ತ: —</div>
      </div>
    `;
    historyBar.parentElement.insertBefore(strip, historyBar);
    return strip;
  }

  function formatSubAmountKn(lakhsVal, unitMeta) {
    const converted = Number(lakhsVal || 0) * unitMeta.factor;
    return `₹${Number(converted.toFixed(2)).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${unitMeta.knShort}`;
  }

  function formatMainAmount(lakhsVal, unitMeta) {
    const converted = Number(lakhsVal || 0) * unitMeta.factor;
    return Number(converted.toFixed(2)).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function updateExecutiveKpiStrip() {
    const strip = mountKpiStrip();
    if (!strip || typeof getFilteredWorks !== "function") return;

    const unitMeta = typeof window.getNorthAmountUnit === "function"
      ? window.getNorthAmountUnit()
      : { key: "lakhs", factor: 1, knShort: "ಲಕ್ಷ" };

    strip.querySelectorAll("[data-kpi-unit]").forEach(elUnit => {
      elUnit.textContent = unitMeta.knShort;
    });

    let works = getFilteredWorks();
    if (typeof VIEW_MODE !== "undefined" && VIEW_MODE === "scptsp" && typeof classifyScpTsp === "function") {
      works = works.filter(w => classifyScpTsp(w[IX.LEKKA]) !== null);
    }

    const today = new Date();
    let sCnt = 0, fCnt = 0, compCnt = 0, overdueCnt = 0;
    let est = 0, rev = 0, mar26 = 0, exp2627 = 0, pendBill = 0, grant = 0;
    const countedGrantKeys = new Set();

    for (let i = 0; i < works.length; i++) {
      const w = works[i];
      if (w[IX.SF] === "F") fCnt++; else sCnt++;

      const st = w[IX.STATUS];
      if (st === "CP" || st === "CF") compCnt++;
      if (typeof isWorkOverdue === "function" && isWorkOverdue(w, today)) overdueCnt++;

      est += Number(w[IX.EST] || 0);
      rev += Number(w[IX.REV] || 0);
      mar26 += Number(w[IX.MAR26] || 0);
      exp2627 += Number(w[IX.EXP2627] || 0);
      pendBill += Number(w[IX.PEND_BILL] || 0);

      if (typeof getGrantMeta === "function") {
        const div = w[IX.DIV];
        const gm = getGrantMeta(div, w[IX.LEKKA]);
        const uniq = `${div}__${gm.key}`;
        if (!countedGrantKeys.has(uniq)) {
          countedGrantKeys.add(uniq);
          grant += gm.value;
        }
      }
    }

    const totCnt = works.length;
    const totExp = mar26 + exp2627;
    const bal = rev - totExp;
    const compPct = totCnt > 0 ? ((compCnt / totCnt) * 100).toFixed(1) : "0.0";
    const expPct = rev > 0 ? ((totExp / rev) * 100).toFixed(1) : "0.0";

    const setText = (id, val) => {
      const node = document.getElementById(id);
      if (node) node.textContent = val;
    };

    setText("kpiTotalWorks", fmtInt(totCnt));
    setText("kpiCompPct", `${compPct}% ಪೂರ್ಣ`);
    setText("kpiWorksSplit", `ಮುಂದುವರೆದ: ${fmtInt(sCnt)} • ಹೊಸ: ${fmtInt(fCnt)}`);

    setText("kpiRevCost", formatMainAmount(rev, unitMeta));
    setText("kpiOrigEst", `ಮೂಲ ಅಂದಾಜು: ${formatSubAmountKn(est, unitMeta)}`);

    setText("kpiGrant", formatMainAmount(grant, unitMeta));
    setText("kpiGrantSub", `${countedGrantKeys.size} ಲೆಕ್ಕ ಶೀರ್ಷಿಕೆಗಳು`);

    setText("kpiTotExp", formatMainAmount(totExp, unitMeta));
    setText("kpiExpPct", `${expPct}% ವೆಚ್ಚ`);
    setText("kpiExpSplit", `2026-27: ${(exp2627 * unitMeta.factor).toFixed(2)} • ಮಾ'26: ${(mar26 * unitMeta.factor).toFixed(2)}`);

    setText("kpiPendBill", formatMainAmount(pendBill, unitMeta));
    setText("kpiOverdueCnt", `${fmtInt(overdueCnt)} ಅವಧಿ ಮೀರಿದ`);
    setText("kpiBalCost", `ಬಾಕಿ ಮೊತ್ತ: ${formatSubAmountKn(bal, unitMeta)}`);
  }

  let kpiRaf = null;
  function scheduleKpiUpdate() {
    if (kpiRaf) cancelAnimationFrame(kpiRaf);
    kpiRaf = requestAnimationFrame(updateExecutiveKpiStrip);
  }

  window.addEventListener("north-unit-changed", scheduleKpiUpdate);

  setTimeout(() => {
    mountKpiStrip();
    updateExecutiveKpiStrip();
    const tbody = document.getElementById("abstractBody");
    if (tbody) {
      const obs = new MutationObserver(scheduleKpiUpdate);
      obs.observe(tbody, { childList: true });
    }
  }, 240);
})();
