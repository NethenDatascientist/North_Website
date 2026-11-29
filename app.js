// ================= CONFIGURATION =================
const FIREBASE_DB_URL = "https://mi-north-zone-abstract-default-rtdb.asia-southeast1.firebasedatabase.app/";
const FIREBASE_PATH   = "/north_zone.json";

// Compact work array indices (matches Code.gs)
const IX = {
  DIV: 0, DIST: 1, TALUK: 2, CONST: 3, LEKKA: 4, WORK: 5,
  SF: 6, EST: 7, GO_DATE: 8, CONT: 9, REV: 10, WO_DATE: 11,
  DUE_DATE: 12, MAR26: 13, EXP2627: 14, PEND_BILL: 15, STATUS: 16
};

// State
let ALL_WORKS = [];
let GRANTS = {};
let LAST_ABSTRACT_ROWS = [];
let OVERDUE_TOGGLE = false;
let AUTO_REFRESH_TIMER = null;

// DOM references
const el = id => document.getElementById(id);
const filters = {
  sf: el('fSF'), status: el('fStatus'), lekka: el('fLekka'),
  div: el('fDiv'), dist: el('fDist'), taluk: el('fTaluk'),
  consti: el('fConst'), estRange: el('fEstRange'),
  overdueRange: el('fOverdueRange'), goRange: el('fGoRange'), woYear: el('fWoYear')
};

// ================= UTILITIES =================
const fmt = n => Number(n || 0).toFixed(2);
const fmtInt = n => Number(n || 0).toLocaleString('en-IN');

function parseIsoDate(s) {
  if (!s) return null;
  const d = new Date(s + 'T00:00:00');
  return isNaN(d.getTime()) ? null : d;
}

function yearsBetween(dateObj, now) {
  return (now - dateObj) / (365.25 * 24 * 60 * 60 * 1000);
}

function isWorkOverdue(w, today) {
  const st = w[IX.STATUS];
  if (st === 'CP' || st === 'CF') return false;
  const due = parseIsoDate(w[IX.DUE_DATE]);
  return due !== null && due < today;
}

// Resolve Grant Key & Combined Flag for ABSTRACT_N mapping
function getGrantMeta(div, lekka) {
  const divGrants = GRANTS[div] || {};
  const u = (lekka || '').toUpperCase().trim();

  if (u.startsWith('SCP')) {
    return { key: 'SCP', combined: true, value: Number(divGrants['SCP'] || 0) };
  }
  if (u.startsWith('TSP')) {
    return { key: 'TSP', combined: true, value: Number(divGrants['TSP'] || 0) };
  }
  if (u === 'KHARLAND' || u === 'PV KHARLAND') {
    const val = divGrants['KHARLAND'] ?? divGrants['PV KHARLAND'] ?? 0;
    return { key: 'KHARLAND', combined: false, value: Number(val) };
  }
  return { key: u, combined: false, value: Number(divGrants[u] || 0) };
}

// ================= DATA FETCH =================
async function loadData(showSpinner = true) {
  if (!el('chkLivePull').checked && !showSpinner) return;
  if (showSpinner) el('loadingOverlay').classList.remove('hidden');

  try {
    const url = `${FIREBASE_DB_URL.replace(/\/$/, '')}${FIREBASE_PATH}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();

    if (!data || !Array.isArray(data.works)) {
      throw new Error('No works array found in Firebase. Run syncToFirebase() in Apps Script first.');
    }

    ALL_WORKS = data.works;
    GRANTS = data.grants || {};

    const updated = data.updatedAt ? new Date(data.updatedAt).toLocaleString('en-IN') : 'Live';
    el('syncTime').textContent = `Synced: ${updated} (${fmtInt(ALL_WORKS.length)} works)`;

    populateBaseDropdowns();
    updateDependentDropdowns();
    renderDashboard();
  } catch (err) {
    console.error(err);
    el('syncTime').textContent = 'Sync Error — Check Firebase URL/Rules';
    el('abstractBody').innerHTML = `<tr><td colspan="25" class="center" style="padding:24px;color:#dc2626;font-weight:600;">
      Error loading data: ${err.message}
    </td></tr>`;
  } finally {
    el('loadingOverlay').classList.add('hidden');
  }
}

// ================= POPULATE DROPDOWNS =================
function fillSelect(selectEl, values, keepValue = true) {
  const prev = keepValue ? selectEl.value : 'ALL';
  selectEl.innerHTML = '<option value="ALL">ALL</option>';
  values.forEach(v => {
    const opt = document.createElement('option');
    opt.value = v;
    opt.textContent = v;
    selectEl.appendChild(opt);
  });
  selectEl.value = values.includes(prev) ? prev : 'ALL';
}

function populateBaseDropdowns() {
  const divs = [...new Set(ALL_WORKS.map(w => w[IX.DIV]).filter(Boolean))].sort();
  const lekkas = [...new Set(ALL_WORKS.map(w => w[IX.LEKKA]).filter(Boolean))].sort();
  fillSelect(filters.div, divs);
  fillSelect(filters.lekka, lekkas);

  // Dynamic years for GO Date & WO Date
  const goYears = [...new Set(ALL_WORKS.map(w => (w[IX.GO_DATE] || '').slice(0, 4)).filter(y => /^\d{4}$/.test(y)))].sort().reverse();
  const woYears = [...new Set(ALL_WORKS.map(w => (w[IX.WO_DATE] || '').slice(0, 4)).filter(y => /^\d{4}$/.test(y)))].sort().reverse();

  const goGrp = el('goYearsGroup');
  goGrp.innerHTML = '';
  goYears.forEach(y => {
    const o = document.createElement('option');
    o.value = `YR_${y}`; o.textContent = `Year ${y}`;
    goGrp.appendChild(o);
  });

  const woGrp = el('woYearsGroup');
  woGrp.innerHTML = '';
  woYears.forEach(y => {
    const o = document.createElement('option');
    o.value = `YR_${y}`; o.textContent = `Year ${y}`;
    woGrp.appendChild(o);
  });
}

// Cascading: Division -> District -> Taluk -> Constituency
function updateDependentDropdowns() {
  const divVal = filters.div.value;
  const byDiv = divVal === 'ALL' ? ALL_WORKS : ALL_WORKS.filter(w => w[IX.DIV] === divVal);
  const dists = [...new Set(byDiv.map(w => w[IX.DIST]).filter(Boolean))].sort();
  fillSelect(filters.dist, dists);

  const distVal = filters.dist.value;
  const byDist = distVal === 'ALL' ? byDiv : byDiv.filter(w => w[IX.DIST] === distVal);
  const taluks = [...new Set(byDist.map(w => w[IX.TALUK]).filter(Boolean))].sort();
  fillSelect(filters.taluk, taluks);

  const talukVal = filters.taluk.value;
  const byTaluk = talukVal === 'ALL' ? byDist : byDist.filter(w => w[IX.TALUK] === talukVal);
  const constis = [...new Set(byTaluk.map(w => w[IX.CONST]).filter(Boolean))].sort();
  fillSelect(filters.consti, constis);
}

// ================= FILTERING ENGINE =================
function getFilteredWorks() {
  const today = new Date();
  const fSF = filters.sf.value;
  const fSt = filters.status.value;
  const fLk = filters.lekka.value;
  const fDv = filters.div.value;
  const fDs = filters.dist.value;
  const fTl = filters.taluk.value;
  const fCn = filters.consti.value;
  const fEs = filters.estRange.value;
  const fOv = filters.overdueRange.value;
  const fGo = filters.goRange.value;
  const fWo = filters.woYear.value;

  return ALL_WORKS.filter(w => {
    if (fSF !== 'ALL' && w[IX.SF] !== fSF) return false;
    if (fSt !== 'ALL' && w[IX.STATUS] !== fSt) return false;
    if (fLk !== 'ALL' && w[IX.LEKKA] !== fLk) return false;
    if (fDv !== 'ALL' && w[IX.DIV] !== fDv) return false;
    if (fDs !== 'ALL' && w[IX.DIST] !== fDs) return false;
    if (fTl !== 'ALL' && w[IX.TALUK] !== fTl) return false;
    if (fCn !== 'ALL' && w[IX.CONST] !== fCn) return false;

    // Estimate cost range
    if (fEs !== 'ALL') {
      const est = Number(w[IX.EST] || 0);
      if (fEs === '0-10' && !(est <= 10)) return false;
      if (fEs === '10-50' && !(est > 10 && est <= 50)) return false;
      if (fEs === '50-100' && !(est > 50 && est <= 100)) return false;
      if (fEs === '100-500' && !(est > 100 && est <= 500)) return false;
      if (fEs === '500-1000' && !(est > 500 && est <= 1000)) return false;
      if (fEs === '1000+' && !(est > 1000)) return false;
    }

    // Overdue quick button or overdue range dropdown
    if (OVERDUE_TOGGLE || fOv !== 'ALL') {
      if (!isWorkOverdue(w, today)) return false;
      if (fOv !== 'ALL' && fOv !== 'OVERDUE_ANY') {
        const yrs = yearsBetween(parseIsoDate(w[IX.DUE_DATE]), today);
        if (fOv === '0-1' && !(yrs < 1)) return false;
        if (fOv === '1-2' && !(yrs >= 1 && yrs < 2)) return false;
        if (fOv === '2-3' && !(yrs >= 2 && yrs < 3)) return false;
        if (fOv === '3-5' && !(yrs >= 3 && yrs < 5)) return false;
        if (fOv === '5+'  && !(yrs >= 5)) return false;
      }
    }

    // GO Date range or specific year
    if (fGo !== 'ALL') {
      const goStr = w[IX.GO_DATE] || '';
      if (fGo.startsWith('YR_')) {
        if (!goStr.startsWith(fGo.slice(3))) return false;
      } else {
        const d = parseIsoDate(goStr);
        if (!d) return false;
        const yrs = yearsBetween(d, today);
        if (fGo === 'AGE_0-1' && !(yrs < 1)) return false;
        if (fGo === 'AGE_1-2' && !(yrs >= 1 && yrs < 2)) return false;
        if (fGo === 'AGE_2-3' && !(yrs >= 2 && yrs < 3)) return false;
        if (fGo === 'AGE_3-5' && !(yrs >= 3 && yrs < 5)) return false;
        if (fGo === 'AGE_5+'  && !(yrs >= 5)) return false;
      }
    }

    // Work Order Date filter
    if (fWo !== 'ALL') {
      const woStr = w[IX.WO_DATE] || '';
      if (fWo === 'ISSUED' && !woStr) return false;
      if (fWo === 'BLANK' && woStr) return false;
      if (fWo.startsWith('YR_') && !woStr.startsWith(fWo.slice(3))) return false;
    }

    return true;
  });
}

// ================= AGGREGATION & RENDERING =================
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
  const sf  = w[IX.SF];
  if (sf === 'S') { b.sCnt++; b.sEst += est; }
  else if (sf === 'F') { b.fCnt++; b.fEst += est; }

  b.totCnt++;
  b.totEst   += est;
  b.cont     += Number(w[IX.CONT] || 0);
  b.rev      += Number(w[IX.REV] || 0);
  b.mar26    += Number(w[IX.MAR26] || 0);
  b.exp2627  += Number(w[IX.EXP2627] || 0);
  b.pendBill += Number(w[IX.PEND_BILL] || 0);

  const st = w[IX.STATUS];
  if (b.hasOwnProperty(st)) b[st]++;
}

function finalizeBucket(b) {
  b.totExp = b.mar26 + b.exp2627;
  b.bal    = b.rev - b.totExp;
}

function addBucket(target, src, grantToAdd) {
  target.sCnt += src.sCnt; target.sEst += src.sEst;
  target.fCnt += src.fCnt; target.fEst += src.fEst;
  target.totCnt += src.totCnt; target.totEst += src.totEst;
  target.cont += src.cont; target.rev += src.rev;
  target.grant += grantToAdd;
  target.mar26 += src.mar26; target.exp2627 += src.exp2627;
  target.totExp += src.totExp; target.pendBill += src.pendBill;
  target.bal += src.bal;
  ['CP','CF','P','TBS','TP','ETS','OTH','CBW'].forEach(k => { target[k] += src[k]; });
}

function updateFilterHighlights() {
  const activeTags = [];
  Object.entries(filters).forEach(([k, sel]) => {
    const isActive = sel.value !== 'ALL';
    sel.classList.toggle('active-filter', isActive);
    if (isActive) activeTags.push(sel.options[sel.selectedIndex].text);
  });
  if (OVERDUE_TOGGLE) activeTags.unshift('Overdue Works');
  const label = activeTags.length ? activeTags.join(' • ') : 'All Works';
  el('currentlyShowing').textContent = label;
  el('printSubtitle').textContent = `2026-27ನೇ ಸಾಲಿನ ಪ್ರಗತಿ ವರದಿ (₹ Lakhs) — Filter: ${label}`;
}

function renderDashboard() {
  updateFilterHighlights();
  const filtered = getFilteredWorks();

  // Group by Division -> Lekkashirshike
  const divMap = new Map();
  filtered.forEach(w => {
    const d = w[IX.DIV];
    const l = w[IX.LEKKA];
    if (!divMap.has(d)) divMap.set(d, new Map());
    const lMap = divMap.get(d);
    if (!lMap.has(l)) lMap.set(l, { bucket: emptyBucket(), works: [] });
    const entry = lMap.get(l);
    addWorkToBucket(entry.bucket, w);
    entry.works.push(w);
  });

  const sortedDivs = [...divMap.keys()].sort();
  const grand = emptyBucket();
  const tbody = el('abstractBody');
  const tfoot = el('abstractFoot');
  tbody.innerHTML = '';
  tfoot.innerHTML = '';
  LAST_ABSTRACT_ROWS = [];

  if (sortedDivs.length === 0) {
    tbody.innerHTML = `<tr><td colspan="25" class="center" style="padding:28px;color:#64748b;">ಆಯ್ಕೆ ಮಾಡಿದ ಫಿಲ್ಟರ್‌ಗಳಿಗೆ ಯಾವುದೇ ಕಾಮಗಾರಿಗಳು ಕಂಡುಬಂದಿಲ್ಲ.</td></tr>`;
    updateKpis(grand);
    el('rowCountMeta').textContent = '0 ಸಾಲುಗಳು';
    return;
  }

  let totalDataRows = 0;

  sortedDivs.forEach(div => {
    const lMap = divMap.get(div);
    const sortedLekkas = [...lMap.keys()].sort();
    const divTotal = emptyBucket();
    const countedGrantKeys = new Set(); // Ensures SCP & TSP combined grants count ONLY ONCE per division!
    let slNo = 1;

    sortedLekkas.forEach(lek => {
      const { bucket, works } = lMap.get(lek);
      finalizeBucket(bucket);

      const gMeta = getGrantMeta(div, lek);
      let grantContribution = 0;
      if (!countedGrantKeys.has(gMeta.key)) {
        countedGrantKeys.add(gMeta.key);
        grantContribution = gMeta.value;
      }

      addBucket(divTotal, bucket, grantContribution);

      const grantDisplayHtml = gMeta.combined
        ? `${fmt(gMeta.value)}<span class="grant-combined">(Combined)</span>`
        : fmt(gMeta.value);
      const grantExportVal = gMeta.combined ? `${fmt(gMeta.value)} (Combined)` : Number(fmt(gMeta.value));

      const tr = document.createElement('tr');
      tr.className = 'data-row';
      tr.innerHTML = `
        <td class="sticky-c1 center">${slNo}</td>
        <td class="sticky-c2 left">${div}</td>
        <td class="sticky-c3 left">${lek}</td>
        <td class="center">${bucket.sCnt}</td>
        <td>${fmt(bucket.sEst)}</td>
        <td class="center">${bucket.fCnt}</td>
        <td>${fmt(bucket.fEst)}</td>
        <td class="center"><strong>${bucket.totCnt}</strong></td>
        <td>${fmt(bucket.totEst)}</td>
        <td>${fmt(bucket.cont)}</td>
        <td>${fmt(bucket.rev)}</td>
        <td class="center">${grantDisplayHtml}</td>
        <td>${fmt(bucket.mar26)}</td>
        <td>${fmt(bucket.exp2627)}</td>
        <td><strong>${fmt(bucket.totExp)}</strong></td>
        <td>${fmt(bucket.pendBill)}</td>
        <td><strong>${fmt(bucket.bal)}</strong></td>
        <td class="center">${bucket.CP}</td>
        <td class="center">${bucket.CF}</td>
        <td class="center">${bucket.P}</td>
        <td class="center">${bucket.TBS}</td>
        <td class="center">${bucket.TP}</td>
        <td class="center">${bucket.ETS}</td>
        <td class="center">${bucket.OTH}</td>
        <td class="center">${bucket.CBW}</td>
      `;
      tr.addEventListener('click', () => openWorkModal(`${div} — ${lek} (${works.length} ಕಾಮಗಾರಿಗಳು)`, works));
      tbody.appendChild(tr);

      LAST_ABSTRACT_ROWS.push([
        slNo, div, lek,
        bucket.sCnt, Number(fmt(bucket.sEst)), bucket.fCnt, Number(fmt(bucket.fEst)),
        bucket.totCnt, Number(fmt(bucket.totEst)), Number(fmt(bucket.cont)), Number(fmt(bucket.rev)),
        grantExportVal, Number(fmt(bucket.mar26)), Number(fmt(bucket.exp2627)),
        Number(fmt(bucket.totExp)), Number(fmt(bucket.pendBill)), Number(fmt(bucket.bal)),
        bucket.CP, bucket.CF, bucket.P, bucket.TBS, bucket.TP, bucket.ETS, bucket.OTH, bucket.CBW
      ]);

      slNo++;
      totalDataRows++;
    });

    // Division Subtotal Row (👉 ಕಲಬುರಗಿ ಒಟ್ಟು)
    addBucket(grand, divTotal, divTotal.grant);
    const subTr = document.createElement('tr');
    subTr.className = 'subtotal-row';
    subTr.innerHTML = `
      <td class="sticky-c1"></td>
      <td class="sticky-c2 left" colspan="2">👉 ${div} ಒಟ್ಟು</td>
      <td class="center">${divTotal.sCnt}</td>
      <td>${fmt(divTotal.sEst)}</td>
      <td class="center">${divTotal.fCnt}</td>
      <td>${fmt(divTotal.fEst)}</td>
      <td class="center">${divTotal.totCnt}</td>
      <td>${fmt(divTotal.totEst)}</td>
      <td>${fmt(divTotal.cont)}</td>
      <td>${fmt(divTotal.rev)}</td>
      <td class="center">${fmt(divTotal.grant)}</td>
      <td>${fmt(divTotal.mar26)}</td>
      <td>${fmt(divTotal.exp2627)}</td>
      <td>${fmt(divTotal.totExp)}</td>
      <td>${fmt(divTotal.pendBill)}</td>
      <td>${fmt(divTotal.bal)}</td>
      <td class="center">${divTotal.CP}</td>
      <td class="center">${divTotal.CF}</td>
      <td class="center">${divTotal.P}</td>
      <td class="center">${divTotal.TBS}</td>
      <td class="center">${divTotal.TP}</td>
      <td class="center">${divTotal.ETS}</td>
      <td class="center">${divTotal.OTH}</td>
      <td class="center">${divTotal.CBW}</td>
    `;
    tbody.appendChild(subTr);

    LAST_ABSTRACT_ROWS.push([
      '', `👉 ${div} ಒಟ್ಟು`, '',
      divTotal.sCnt, Number(fmt(divTotal.sEst)), divTotal.fCnt, Number(fmt(divTotal.fEst)),
      divTotal.totCnt, Number(fmt(divTotal.totEst)), Number(fmt(divTotal.cont)), Number(fmt(divTotal.rev)),
      Number(fmt(divTotal.grant)), Number(fmt(divTotal.mar26)), Number(fmt(divTotal.exp2627)),
      Number(fmt(divTotal.totExp)), Number(fmt(divTotal.pendBill)), Number(fmt(divTotal.bal)),
      divTotal.CP, divTotal.CF, divTotal.P, divTotal.TBS, divTotal.TP, divTotal.ETS, divTotal.OTH, divTotal.CBW
    ]);
  });

  // Grand Total Row
  const gTr = document.createElement('tr');
  gTr.className = 'grand-row';
  gTr.innerHTML = `
    <td class="sticky-c1"></td>
    <td class="sticky-c2 left" colspan="2">ಒಟ್ಟು (GRAND TOTAL)</td>
    <td class="center">${grand.sCnt}</td>
    <td>${fmt(grand.sEst)}</td>
    <td class="center">${grand.fCnt}</td>
    <td>${fmt(grand.fEst)}</td>
    <td class="center">${grand.totCnt}</td>
    <td>${fmt(grand.totEst)}</td>
    <td>${fmt(grand.cont)}</td>
    <td>${fmt(grand.rev)}</td>
    <td class="center">${fmt(grand.grant)}</td>
    <td>${fmt(grand.mar26)}</td>
    <td>${fmt(grand.exp2627)}</td>
    <td>${fmt(grand.totExp)}</td>
    <td>${fmt(grand.pendBill)}</td>
    <td>${fmt(grand.bal)}</td>
    <td class="center">${grand.CP}</td>
    <td class="center">${grand.CF}</td>
    <td class="center">${grand.P}</td>
    <td class="center">${grand.TBS}</td>
    <td class="center">${grand.TP}</td>
    <td class="center">${grand.ETS}</td>
    <td class="center">${grand.OTH}</td>
    <td class="center">${grand.CBW}</td>
  `;
  tfoot.appendChild(gTr);

  LAST_ABSTRACT_ROWS.push([
    '', 'ಒಟ್ಟು (GRAND TOTAL)', '',
    grand.sCnt, Number(fmt(grand.sEst)), grand.fCnt, Number(fmt(grand.fEst)),
    grand.totCnt, Number(fmt(grand.totEst)), Number(fmt(grand.cont)), Number(fmt(grand.rev)),
    Number(fmt(grand.grant)), Number(fmt(grand.mar26)), Number(fmt(grand.exp2627)),
    Number(fmt(grand.totExp)), Number(fmt(grand.pendBill)), Number(fmt(grand.bal)),
    grand.CP, grand.CF, grand.P, grand.TBS, grand.TP, grand.ETS, grand.OTH, grand.CBW
  ]);

  updateKpis(grand);
  el('rowCountMeta').textContent = `${totalDataRows} ಸಾಲುಗಳು • ${sortedDivs.length} ವಿಭಾಗಗಳು`;
}

function updateKpis(g) {
  el('kpiWorks').textContent    = fmtInt(g.totCnt);
  el('kpiWorksSub').textContent = `ಮುಂದುವರೆದ (S): ${fmtInt(g.sCnt)} | ಹೊಸ (F): ${fmtInt(g.fCnt)}`;
  el('kpiEst').textContent      = `₹ ${Number(fmt(g.totEst)).toLocaleString('en-IN')}`;
  el('kpiRevSub').textContent   = `ಪರಿಷ್ಕೃತ: ₹ ${Number(fmt(g.rev)).toLocaleString('en-IN')} L`;
  el('kpiGrant').textContent    = `₹ ${Number(fmt(g.grant)).toLocaleString('en-IN')}`;
  el('kpiExp').textContent      = `₹ ${Number(fmt(g.totExp)).toLocaleString('en-IN')}`;
  el('kpiExpSub').textContent   = `2026-27 ವೆಚ್ಚ: ₹ ${Number(fmt(g.exp2627)).toLocaleString('en-IN')} L`;
  el('kpiBal').textContent      = `₹ ${Number(fmt(g.bal)).toLocaleString('en-IN')}`;
  el('kpiPendSub').textContent  = `ಬಾಕಿ ಬಿಲ್: ₹ ${Number(fmt(g.pendBill)).toLocaleString('en-IN')} L`;
}

// ================= WORK DRILL-DOWN MODAL =================
let MODAL_WORKS = [];
function openWorkModal(title, works) {
  MODAL_WORKS = works;
  el('modalTitle').textContent = title;
  el('modalSearch').value = '';
  renderModalRows(works);
  el('workModal').classList.remove('hidden');
}

function renderModalRows(list) {
  const body = el('modalBody');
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
      <td class="work-name">${w[IX.WORK]}</td>
      <td>${w[IX.SF]}</td>
      <td>${fmt(w[IX.EST])}</td>
      <td>${fmt(w[IX.REV])}</td>
      <td>${fmt(totExp)}</td>
      <td>${fmt(bal)}</td>
      <td>${w[IX.GO_DATE] || '—'}</td>
      <td>${w[IX.WO_DATE] || '—'}</td>
      <td>${w[IX.DUE_DATE] || '—'}</td>
      <td><strong>${w[IX.STATUS]}</strong></td>
    </tr>`;
  }).join('');

  if (list.length > maxShow) {
    body.innerHTML += `<tr><td colspan="14" style="text-align:center;padding:10px;color:#64748b;">
      Showing first ${maxShow} of ${list.length} works. Use search above to narrow down.
    </td></tr>`;
  }
}

el('modalSearch').addEventListener('input', e => {
  const q = e.target.value.trim().toLowerCase();
  if (!q) return renderModalRows(MODAL_WORKS);
  const matched = MODAL_WORKS.filter(w =>
    (w[IX.WORK] + ' ' + w[IX.DIST] + ' ' + w[IX.TALUK] + ' ' + w[IX.CONST] + ' ' + w[IX.STATUS])
      .toLowerCase().includes(q)
  );
  renderModalRows(matched);
});

el('modalClose').addEventListener('click', () => el('workModal').classList.add('hidden'));
el('workModal').addEventListener('click', e => {
  if (e.target === el('workModal')) el('workModal').classList.add('hidden');
});

// ================= EXCEL & PDF DOWNLOAD =================
el('btnExcel').addEventListener('click', () => {
  if (!LAST_ABSTRACT_ROWS.length) return;
  const headers = [
    'ಕ್ರ.ಸಂ', 'ವಲಯ / ವಿಭಾಗ', 'ಲೆಕ್ಕ ಶೀರ್ಷಿಕೆ',
    'ಮುಂದುವರೆದ ಕಾಮಗಾರಿಗಳ ಸಂಖ್ಯೆ', 'ಮುಂದುವರೆದ ಕಾಮಗಾರಿಗಳ ಅಂದಾಜು ಮೊತ್ತ',
    'ಹೊಸ ಕಾಮಗಾರಿಗಳ ಸಂಖ್ಯೆ', 'ಹೊಸ ಕಾಮಗಾರಿಗಳ ಅಂದಾಜು ಮೊತ್ತ',
    'ಒಟ್ಟು ಕಾಮಗಾರಿಗಳ ಸಂಖ್ಯೆ', 'ಒಟ್ಟು ಅಂದಾಜು ಮೊತ್ತ',
    'ಗುತ್ತಿಗೆ ಮೊತ್ತ (ಜಿ.ಎಸ್.ಟಿ ಸೇರಿದಂತೆ)', 'ಪರಿಷ್ಕೃತ ಅಂದಾಜು ಮೊತ್ತ (ಜಿ.ಎಸ್.ಟಿ ಸೇರಿದಂತೆ)',
    '2026-27ನೇ ಸಾಲಿಗೆ ಹಂಚಿಕೆಯಾದ ಅನುದಾನ', 'ಮಾರ್ಚ್ 2026 ವರೆಗಿನ ವೆಚ್ಚ',
    '2026-27ನೇ ಸಾಲಿನ ವೆಚ್ಚ', 'ಒಟ್ಟಾರೆ ವೆಚ್ಚ', 'ಬಾಕಿ ಬಿಲ್ಲಿನ ಮೊತ್ತ',
    'ಕಾಮಗಾರಿಯನ್ನು ಪೂರ್ಣಗೊಳಿಸಲು ಬೇಕಾಗುವ ಬಾಕಿ ಮೊತ್ತ',
    'CP', 'CF', 'P', 'TBS', 'TP', 'ETS', 'OTH', 'CBW'
  ];

  const sheetData = [
    ['ಉತ್ತರ ವಲಯ - ಸಣ್ಣ ನೀರಾವರಿ ಕಾಮಗಾರಿಗಳ ಪ್ರಗತಿ ವರದಿ (2026-27)'],
    ['Filter: ' + el('currentlyShowing').textContent],
    headers,
    ...LAST_ABSTRACT_ROWS
  ];

  const ws = XLSX.utils.aoa_to_sheet(sheetData);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'North_Zone_Abstract');
  const stamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `North_Zone_Abstract_${stamp}.xlsx`);
});

el('btnPdf').addEventListener('click', () => window.print());

// ================= EVENT WIRING =================
filters.div.addEventListener('change', () => { updateDependentDropdowns(); renderDashboard(); });
filters.dist.addEventListener('change', () => { updateDependentDropdowns(); renderDashboard(); });
filters.taluk.addEventListener('change', () => { updateDependentDropdowns(); renderDashboard(); });
['sf','status','lekka','consti','estRange','overdueRange','goRange','woYear'].forEach(k => {
  filters[k].addEventListener('change', renderDashboard);
});

el('btnOverdue').addEventListener('click', () => {
  OVERDUE_TOGGLE = !OVERDUE_TOGGLE;
  el('btnOverdue').classList.toggle('active', OVERDUE_TOGGLE);
  renderDashboard();
});

el('btnReset').addEventListener('click', () => {
  Object.values(filters).forEach(s => { s.value = 'ALL'; });
  OVERDUE_TOGGLE = false;
  el('btnOverdue').classList.remove('active');
  updateDependentDropdowns();
  renderDashboard();
});

el('btnRefresh').addEventListener('click', () => loadData(true));

el('chkLivePull').addEventListener('change', e => {
  el('liveDot').classList.toggle('paused', !e.target.checked);
  if (e.target.checked) loadData(false);
});

// Initial load + gentle 5-minute auto-refresh when DATA PULL is ON
loadData(true);
AUTO_REFRESH_TIMER = setInterval(() => {
  if (el('chkLivePull').checked) loadData(false);
}, 5 * 60 * 1000);
