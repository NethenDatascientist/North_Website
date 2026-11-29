// ================= CONFIGURATION =================
const FIREBASE_DB_URL = "https://mi-north-zone-abstract-default-rtdb.asia-southeast1.firebasedatabase.app";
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
let LAST_ABSTRACT_ROWS = [];
let LAST_HEADERS = [];
let OVERDUE_TOGGLE = false;
let VIEW_MODE = "division"; // 'division' | 'mathakshethra' | 'taluk'
let MODAL_WORKS = [];

// DOM References
const el = id => document.getElementById(id);
const filters = {
  sf: el("fSF"),
  status: el("fStatus"),
  lekka: el("fLekka"),
  div: el("fDiv"),
  dist: el("fDist"),
  taluk: el("fTaluk"),
  consti: el("fConst"),
  estRange: el("fEstRange"),
  overdueRange: el("fOverdueRange"),
  goRange: el("fGoRange"),
  woYear: el("fWoYear")
};

// ================= UTILITIES =================
const fmt = n => Number(n || 0).toFixed(2);
const fmtInt = n => Number(n || 0).toLocaleString("en-IN");

function cleanStr(s) {
  return String(s || "").replace(/[\u200B-\u200D\uFEFF]/g, "").trim();
}

function parseIsoDate(s) {
  if (!s) return null;
  const d = new Date(String(s).slice(0, 10) + "T00:00:00");
  return isNaN(d.getTime()) ? null : d;
}

function yearsBetween(dateObj, now) {
  return (now - dateObj) / (365.25 * 24 * 60 * 60 * 1000);
}

// Financial Year helper: Apr 1 to Mar 31 -> e.g. "2025-2026"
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

// Resolve ABSTRACT_N grant amount & Combined flag
function getGrantMeta(div, lekka) {
  const divGrants = GRANTS[div] || {};
  const u = (lekka || "").toUpperCase().trim();

  if (u.startsWith("SCP")) {
    return { key: "SCP", combined: true, value: Number(divGrants["SCP"] || 0) };
  }
  if (u.startsWith("TSP")) {
    return { key: "TSP", combined: true, value: Number(divGrants["TSP"] || 0) };
  }
  if (u === "KHARLAND" || u === "PV KHARLAND") {
    const val = divGrants["KHARLAND"] ?? divGrants["PV KHARLAND"] ?? 0;
    return { key: "KHARLAND", combined: false, value: Number(val) };
  }
  return { key: u, combined: false, value: Number(divGrants[u] || 0) };
}

// ================= DATA NORMALIZATION & FETCH =================
function applyLoadedData(data) {
  const rawWorks = Array.isArray(data.works) ? data.works : [];
  WORK_INDEX_MAP = new WeakMap();

  // Auto-handle both 16-col (new fast Code.gs) and 17-col (old Code.gs) payloads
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
  // 1. Instant render from browser cache (makes opening the site immediate)
  const cachedRaw = localStorage.getItem(CACHE_KEY);
  if (cachedRaw && !forceSpinner) {
    try {
      applyLoadedData(JSON.parse(cachedRaw));
      el("loadingOverlay")?.classList.add("hidden");
    } catch (e) {}
  } else {
    el("loadingOverlay")?.classList.remove("hidden");
  }

  // 2. Refresh latest data from Firebase
  try {
    const url = `${FIREBASE_DB_URL.replace(/\/$/, "")}${FIREBASE_PATH}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();

    if (!data || !Array.isArray(data.works)) {
      throw new Error("No works found in Firebase. Run syncToFirebase() in Apps Script.");
    }

    try { localStorage.setItem(CACHE_KEY, JSON.stringify(data)); } catch (e) {}
    applyLoadedData(data);
  } catch (err) {
    console.error(err);
    if (!ALL_WORKS.length) {
      if (el("syncTime")) el("syncTime").textContent = "Sync Error";
      if (el("abstractBody")) {
        el("abstractBody").innerHTML = `<tr><td colspan="27" class="center" style="padding:24px;color:#dc2626;font-weight:600;">Error loading data: ${err.message}</td></tr>`;
      }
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

function populateBaseDropdowns() {
  const divs = [...new Set(ALL_WORKS.map(w => w[IX.DIV]).filter(Boolean))].sort();
  const lekkas = [...new Set(ALL_WORKS.map(w => w[IX.LEKKA]).filter(Boolean))].sort();
  fillSelect(filters.div, divs);
  fillSelect(filters.lekka, lekkas);

  // Financial Years (Apr–Mar), e.g., "2025-2026"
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

// Cascading: Division -> District -> Taluk -> Constituency
function updateDependentDropdowns() {
  const divVal = filters.div?.value || "ALL";
  const byDiv = divVal === "ALL" ? ALL_WORKS : ALL_WORKS.filter(w => w[IX.DIV] === divVal);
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
  const fSt = filters.status?.value || "ALL";
  const fLk = filters.lekka?.value || "ALL";
  const fDv = filters.div?.value || "ALL";
  const fDs = filters.dist?.value || "ALL";
  const fTl = filters.taluk?.value || "ALL";
  const fCn = filters.consti?.value || "ALL";
  const fEs = filters.estRange?.value || "ALL";
  const fOv = filters.overdueRange?.value || "ALL";
  const fGo = filters.goRange?.value || "ALL";
  const fWo = filters.woYear?.value || "ALL";

  return ALL_WORKS.filter(w => {
    if (fSF !== "ALL" && w[IX.SF] !== fSF) return false;
    if (fSt !== "ALL" && w[IX.STATUS] !== fSt) return false;
    if (fLk !== "ALL" && w[IX.LEKKA] !== fLk) return false;
    if (fDv !== "ALL" && w[IX.DIV] !== fDv) return false;
    if (fDs !== "ALL" && w[IX.DIST] !== fDs) return false;
    if (fTl !== "ALL" && w[IX.TALUK] !== fTl) return false;
    if (fCn !== "ALL" && w[IX.CONST] !== fCn) return false;

    // Original Estimate Range (Lakhs)
    if (fEs !== "ALL") {
      const est = Number(w[IX.EST] || 0);
      if (fEs === "0-10" && !(est <= 10)) return false;
      if (fEs === "10-50" && !(est > 10 && est <= 50)) return false;
      if (fEs === "50-100" && !(est > 50 && est <= 100)) return false;
      if (fEs === "100-500" && !(est > 100 && est <= 500)) return false;
      if (fEs === "500-1000" && !(est > 500 && est <= 1000)) return false;
      if (fEs === "1000+" && !(est > 1000)) return false;
    }

    // Overdue Button or Overdue Years Dropdown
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

    // GO Date Financial Year filter
    if (fGo !== "ALL") {
      if (getFinancialYear(w[IX.GO_DATE]) !== fGo) return false;
    }

    // Work Order Date Financial Year filter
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
  const sf = w[IX.SF];
  if (sf === "F") {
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
  Object.values(filters).forEach(sel => {
    if (!sel) return;
    const isActive = sel.value !== "ALL";
    sel.classList.toggle("active-filter", isActive);
    if (isActive) activeTags.push(sel.options[sel.selectedIndex].text);
  });
  if (OVERDUE_TOGGLE) activeTags.unshift("Overdue Works");
  const label = activeTags.length ? activeTags.join(" • ") : "All Works";
  if (el("currentlyShowing")) el("currentlyShowing").textContent = label;
  if (el("printSubtitle")) {
    el("printSubtitle").textContent = `2026-27ನೇ ಸಾಲಿನ ಪ್ರಗತಿ ವರದಿ (₹ Lakhs) — Filter: ${label}`;
  }
}

// ================= TABLE RENDERING =================
function buildTableHeader() {
  const baseMid = VIEW_MODE === "mathakshethra"
    ? ["ಮತಕ್ಷೇತ್ರ"]
    : VIEW_MODE === "taluk"
      ? ["ಮತಕ್ಷೇತ್ರ", "ತಾಲ್ಲೂಕು"]
      : [];

  LAST_HEADERS = [
    "ಕ್ರ.ಸಂ", "ವಲಯ / ವಿಭಾಗ", ...baseMid, "ಲೆಕ್ಕ ಶೀರ್ಷಿಕೆ",
    "ಮುಂದುವರೆದ ಕಾಮಗಾರಿಗಳ ಸಂಖ್ಯೆ", "ಮುಂದುವರೆದ ಕಾಮಗಾರಿಗಳ ಅಂದಾಜು ಮೊತ್ತ",
    "ಹೊಸ ಕಾಮಗಾರಿಗಳ ಸಂಖ್ಯೆ", "ಹೊಸ ಕಾಮಗಾರಿಗಳ ಅಂದಾಜು ಮೊತ್ತ",
    "ಒಟ್ಟು ಕಾಮಗಾರಿಗಳ ಸಂಖ್ಯೆ", "ಒಟ್ಟು ಅಂದಾಜು ಮೊತ್ತ",
    "ಗುತ್ತಿಗೆ ಮೊತ್ತ (ಜಿ.ಎಸ್.ಟಿ ಸೇರಿದಂತೆ)", "ಪರಿಷ್ಕೃತ ಅಂದಾಜು ಮೊತ್ತ (ಜಿ.ಎಸ್.ಟಿ ಸೇರಿದಂತೆ)",
    "2026-27ನೇ ಸಾಲಿಗೆ ಹಂಚಿಕೆಯಾದ ಅನುದಾನ", "ಮಾರ್ಚ್ 2026 ವರೆಗಿನ ವೆಚ್ಚ",
    "2026-27ನೇ ಸಾಲಿನ ವೆಚ್ಚ", "ಒಟ್ಟಾರೆ ವೆಚ್ಚ", "ಬಾಕಿ ಬಿಲ್ಲಿನ ಮೊತ್ತ",
    "ಕಾಮಗಾರಿಯನ್ನು ಪೂರ್ಣಗೊಳಿಸಲು ಬೇಕಾಗುವ ಬಾಕಿ ಮೊತ್ತ",
    "CP", "CF", "P", "TBS", "TP", "ETS", "OTH", "CBW"
  ];

  const thCells = LAST_HEADERS.map((h, i) => {
    const cls = i === 0 ? "sticky-c1"
      : i === 1 ? "sticky-c2"
      : i === 2 ? "sticky-c3"
      : h.includes("ಹಂಚಿಕೆಯಾದ ಅನುದಾನ") ? "col-grant"
      : i >= LAST_HEADERS.length - 8 ? "col-st" : "";
    return `<th class="${cls}">${h}</th>`;
  }).join("");

  const numCells = LAST_HEADERS.map((_, i) => {
    const cls = i === 0 ? "sticky-c1" : i === 1 ? "sticky-c2" : i === 2 ? "sticky-c3" : "";
    return `<th class="col-num ${cls}">${i + 1}</th>`;
  }).join("");

  if (el("abstractHead")) {
    el("abstractHead").innerHTML = `<tr>${thCells}</tr><tr class="num-row">${numCells}</tr>`;
  }
}

function metricCellsHtml(b, grantHtml) {
  return `
    <td class="center">${b.sCnt}</td><td>${fmt(b.sEst)}</td>
    <td class="center">${b.fCnt}</td><td>${fmt(b.fEst)}</td>
    <td class="center"><strong>${b.totCnt}</strong></td><td>${fmt(b.totEst)}</td>
    <td>${fmt(b.cont)}</td><td>${fmt(b.rev)}</td>
    <td class="center">${grantHtml}</td>
    <td>${fmt(b.mar26)}</td><td>${fmt(b.exp2627)}</td>
    <td><strong>${fmt(b.totExp)}</strong></td><td>${fmt(b.pendBill)}</td>
    <td><strong>${fmt(b.bal)}</strong></td>
    <td class="center">${b.CP}</td><td class="center">${b.CF}</td>
    <td class="center">${b.P}</td><td class="center">${b.TBS}</td>
    <td class="center">${b.TP}</td><td class="center">${b.ETS}</td>
    <td class="center">${b.OTH}</td><td class="center">${b.CBW}</td>
  `;
}

function metricExportArr(b, grantVal) {
  return [
    b.sCnt, Number(fmt(b.sEst)), b.fCnt, Number(fmt(b.fEst)),
    b.totCnt, Number(fmt(b.totEst)), Number(fmt(b.cont)), Number(fmt(b.rev)),
    grantVal, Number(fmt(b.mar26)), Number(fmt(b.exp2627)),
    Number(fmt(b.totExp)), Number(fmt(b.pendBill)), Number(fmt(b.bal)),
    b.CP, b.CF, b.P, b.TBS, b.TP, b.ETS, b.OTH, b.CBW
  ];
}

function renderDashboard() {
  buildTableHeader();
  updateFilterHighlights();

  const filtered = getFilteredWorks();
  const tbody = el("abstractBody");
  const tfoot = el("abstractFoot");
  if (!tbody || !tfoot) return;

  tbody.innerHTML = "";
  tfoot.innerHTML = "";
  LAST_ABSTRACT_ROWS = [];

  const totalCols = LAST_HEADERS.length;
  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="${totalCols}" class="center" style="padding:28px;color:#64748b;">ಆಯ್ಕೆ ಮಾಡಿದ ಫಿಲ್ಟರ್‌ಗಳಿಗೆ ಯಾವುದೇ ಕಾಮಗಾರಿಗಳು ಕಂಡುಬಂದಿಲ್ಲ.</td></tr>`;
    if (el("rowCountMeta")) el("rowCountMeta").textContent = "0 ಸಾಲುಗಳು";
    return;
  }

  let totalDataRows = 0;
  const grand = emptyBucket();
  const extraColsCount = VIEW_MODE === "mathakshethra" ? 1 : VIEW_MODE === "taluk" ? 2 : 0;

  // 1. TOP ZONE SUMMARY BLOCK ("ಉತ್ತರ ವಲಯ") in Division Wise mode
  if (VIEW_MODE === "division") {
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
        let gKey = lek;
        activeDivs.forEach(d => {
          const gm = getGrantMeta(d, lek);
          lekGrantSum += gm.value;
          isCombined = gm.combined;
          gKey = gm.key;
        });

        let grantContrib = 0;
        if (!countedZoneGrants.has(gKey)) {
          countedZoneGrants.add(gKey);
          grantContrib = lekGrantSum;
        }
        addBucket(zoneTotal, bucket, grantContrib);

        const gHtml = isCombined
          ? `${fmt(lekGrantSum)}<span class="grant-combined">(Combined)</span>`
          : fmt(lekGrantSum);
        const gExp = isCombined
          ? `${fmt(lekGrantSum)} (Combined)`
          : Number(fmt(lekGrantSum));

        const tr = document.createElement("tr");
        tr.className = "data-row zone-row";
        tr.innerHTML = `<td class="sticky-c1 center">${zSl}</td><td class="sticky-c2 left">ಉತ್ತರ ವಲಯ</td><td class="sticky-c3 left">${lek}</td>${metricCellsHtml(bucket, gHtml)}`;
        tr.addEventListener("click", () => openWorkModal(`ಉತ್ತರ ವಲಯ — ${lek} (${works.length} ಕಾಮಗಾರಿಗಳು)`, works));
        tbody.appendChild(tr);

        LAST_ABSTRACT_ROWS.push([zSl, "ಉತ್ತರ ವಲಯ", lek, ...metricExportArr(bucket, gExp)]);
        zSl++;
      });

      const zSub = document.createElement("tr");
      zSub.className = "subtotal-row zone-subtotal";
      zSub.innerHTML = `<td class="sticky-c1"></td><td class="sticky-c2 left" colspan="2">👉 ಉತ್ತರ ವಲಯ ಒಟ್ಟು</td>${metricCellsHtml(zoneTotal, fmt(zoneTotal.grant))}`;
      tbody.appendChild(zSub);
      LAST_ABSTRACT_ROWS.push(["", "👉 ಉತ್ತರ ವಲಯ ಒಟ್ಟು", "", ...metricExportArr(zoneTotal, Number(fmt(zoneTotal.grant)))]);
    }
  }

  // 2. MAIN GROUPED BLOCKS (Division / Mathakshethra / Taluk)
  const groupMap = new Map();
  filtered.forEach(w => {
    const div = w[IX.DIV];
    const con = w[IX.CONST] || "—";
    const tal = w[IX.TALUK] || "—";
    const lek = w[IX.LEKKA];

    const gKey = VIEW_MODE === "division" ? div
      : VIEW_MODE === "mathakshethra" ? `${div}|||${con}`
      : `${div}|||${tal}`;

    if (!groupMap.has(gKey)) groupMap.set(gKey, { div, con, tal, lekkas: new Map() });
    const gObj = groupMap.get(gKey);
    if (!gObj.lekkas.has(lek)) gObj.lekkas.set(lek, { bucket: emptyBucket(), works: [], consts: new Set() });
    const lObj = gObj.lekkas.get(lek);
    addWorkToBucket(lObj.bucket, w);
    lObj.works.push(w);
    if (con && con !== "—") lObj.consts.add(con);
  });

  [...groupMap.keys()].sort().forEach(gKey => {
    const gObj = groupMap.get(gKey);
    const subTotal = emptyBucket();
    const countedGrantKeys = new Set();
    let sl = 1;

    [...gObj.lekkas.keys()].sort().forEach(lek => {
      const { bucket, works, consts } = gObj.lekkas.get(lek);
      finalizeBucket(bucket);

      // Grants are division-level; count SCP/TSP combined only once per division
      let gHtml = "—", gExp = "", grantContrib = 0;
      if (VIEW_MODE === "division") {
        const gm = getGrantMeta(gObj.div, lek);
        if (!countedGrantKeys.has(gm.key)) {
          countedGrantKeys.add(gm.key);
          grantContrib = gm.value;
        }
        gHtml = gm.combined
          ? `${fmt(gm.value)}<span class="grant-combined">(Combined)</span>`
          : fmt(gm.value);
        gExp = gm.combined
          ? `${fmt(gm.value)} (Combined)`
          : Number(fmt(gm.value));
      }

      addBucket(subTotal, bucket, grantContrib);

      const constLabel = [...consts].join(", ") || "—";
      const midCells = VIEW_MODE === "mathakshethra"
        ? `<td class="sticky-c3 left">${gObj.con}</td><td class="left">${lek}</td>`
        : VIEW_MODE === "taluk"
          ? `<td class="sticky-c3 left">${constLabel}</td><td class="left">${gObj.tal}</td><td class="left">${lek}</td>`
          : `<td class="sticky-c3 left">${lek}</td>`;

      const midExport = VIEW_MODE === "mathakshethra" ? [gObj.con, lek]
        : VIEW_MODE === "taluk" ? [constLabel, gObj.tal, lek]
        : [lek];

      const tr = document.createElement("tr");
      tr.className = "data-row";
      tr.innerHTML = `<td class="sticky-c1 center">${sl}</td><td class="sticky-c2 left">${gObj.div}</td>${midCells}${metricCellsHtml(bucket, gHtml)}`;

      const titleLabel = VIEW_MODE === "division" ? `${gObj.div} — ${lek}`
        : VIEW_MODE === "mathakshethra" ? `${gObj.div} / ${gObj.con} — ${lek}`
        : `${gObj.div} / ${gObj.tal} — ${lek}`;
      tr.addEventListener("click", () => openWorkModal(`${titleLabel} (${works.length} ಕಾಮಗಾರಿಗಳು)`, works));
      tbody.appendChild(tr);

      LAST_ABSTRACT_ROWS.push([sl, gObj.div, ...midExport, ...metricExportArr(bucket, gExp)]);
      sl++;
      totalDataRows++;
    });

    addBucket(grand, subTotal, subTotal.grant);
    const subLabel = VIEW_MODE === "division" ? `👉 ${gObj.div} ಒಟ್ಟು`
      : VIEW_MODE === "mathakshethra" ? `👉 ${gObj.con} ಒಟ್ಟು`
      : `👉 ${gObj.tal} ಒಟ್ಟು`;

    const subGrantHtml = VIEW_MODE === "division" ? fmt(subTotal.grant) : "—";
    const subGrantExp = VIEW_MODE === "division" ? Number(fmt(subTotal.grant)) : "";

    const subTr = document.createElement("tr");
    subTr.className = "subtotal-row";
    subTr.innerHTML = `<td class="sticky-c1"></td><td class="sticky-c2 left" colspan="${2 + extraColsCount}">${subLabel}</td>${metricCellsHtml(subTotal, subGrantHtml)}`;
    tbody.appendChild(subTr);

    const padBlanks = Array(1 + extraColsCount).fill("");
    LAST_ABSTRACT_ROWS.push(["", subLabel, ...padBlanks, ...metricExportArr(subTotal, subGrantExp)]);
  });

  // 3. GRAND TOTAL ROW
  const grandGrantHtml = VIEW_MODE === "division" ? fmt(grand.grant) : "—";
  const grandGrantExp = VIEW_MODE === "division" ? Number(fmt(grand.grant)) : "";

  const gTr = document.createElement("tr");
  gTr.className = "grand-row";
  gTr.innerHTML = `<td class="sticky-c1"></td><td class="sticky-c2 left" colspan="${2 + extraColsCount}">ಒಟ್ಟು (GRAND TOTAL)</td>${metricCellsHtml(grand, grandGrantHtml)}`;
  tfoot.appendChild(gTr);

  const grandPad = Array(1 + extraColsCount).fill("");
  LAST_ABSTRACT_ROWS.push(["", "ಒಟ್ಟು (GRAND TOTAL)", ...grandPad, ...metricExportArr(grand, grandGrantExp)]);

  if (el("rowCountMeta")) {
    el("rowCountMeta").textContent = `${totalDataRows} ಸಾಲುಗಳು • ${fmtInt(grand.totCnt)} ಕಾಮಗಾರಿಗಳು`;
  }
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

function getWorkName(w) {
  if (!WORK_NAMES) return "—";
  const idx = WORK_INDEX_MAP.get(w);
  return idx !== undefined ? (WORK_NAMES[idx] || "—") : "—";
}

async function openWorkModal(title, works) {
  MODAL_WORKS = works;
  if (el("modalTitle")) el("modalTitle").textContent = title;
  if (el("modalSearch")) el("modalSearch").value = "";
  if (el("modalBody")) {
    el("modalBody").innerHTML = '<tr><td colspan="14" style="text-align:center;padding:22px;color:#475569;">ಕಾಮಗಾರಿಗಳ ಹೆಸರು ಲೋಡ್ ಆಗುತ್ತಿದೆ...</td></tr>';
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
    body.innerHTML += `<tr><td colspan="14" style="text-align:center;padding:10px;color:#64748b;">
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

// ================= EXCEL & PDF DOWNLOAD =================
el("btnExcel")?.addEventListener("click", () => {
  if (!LAST_ABSTRACT_ROWS.length) return;
  const colNums = LAST_HEADERS.map((_, i) => i + 1);
  const modeLabel = VIEW_MODE === "division" ? "Division_Wise"
    : VIEW_MODE === "mathakshethra" ? "Mathakshethra_Wise"
    : "Taluk_Wise";

  const sheetData = [
    ["ಉತ್ತರ ವಲಯ - ಸಣ್ಣ ನೀರಾವರಿ ಕಾಮಗಾರಿಗಳ ಪ್ರಗತಿ ವರದಿ (2026-27)"],
    ["View: " + modeLabel + " | Filter: " + (el("currentlyShowing")?.textContent || "All Works")],
    LAST_HEADERS,
    colNums,
    ...LAST_ABSTRACT_ROWS
  ];

  const ws = XLSX.utils.aoa_to_sheet(sheetData);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, modeLabel);
  const stamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `North_Zone_${modeLabel}_${stamp}.xlsx`);
});

el("btnPdf")?.addEventListener("click", () => window.print());

// ================= EVENT WIRING =================
filters.div?.addEventListener("change", () => { updateDependentDropdowns(); renderDashboard(); });
filters.dist?.addEventListener("change", () => { updateDependentDropdowns(); renderDashboard(); });
filters.taluk?.addEventListener("change", () => { updateDependentDropdowns(); renderDashboard(); });

["sf", "status", "lekka", "consti", "estRange", "overdueRange", "goRange", "woYear"].forEach(k => {
  filters[k]?.addEventListener("change", renderDashboard);
});

el("btnOverdue")?.addEventListener("click", () => {
  OVERDUE_TOGGLE = !OVERDUE_TOGGLE;
  el("btnOverdue").classList.toggle("active", OVERDUE_TOGGLE);
  renderDashboard();
});

el("btnReset")?.addEventListener("click", () => {
  Object.values(filters).forEach(s => { if (s) s.value = "ALL"; });
  OVERDUE_TOGGLE = false;
  el("btnOverdue")?.classList.remove("active");
  updateDependentDropdowns();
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

// Start
loadData(false);
