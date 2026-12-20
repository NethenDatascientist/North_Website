/* =====================================================================
   North Zone — UI polish layer (animations only; never touches data logic)
   Everything here is progressive enhancement: if this file fails, the
   dashboard still works exactly as before.
   ===================================================================== */
(function () {
  "use strict";

  var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  /* ---------- 1. Header gets a deeper shadow once the page scrolls ---------- */
  var topbar = $(".topbar");
  var topBtn = null;
  function onScroll() {
    var y = window.scrollY || document.documentElement.scrollTop;
    if (topbar) topbar.classList.toggle("is-scrolled", y > 12);
    if (topBtn) topBtn.classList.toggle("show", y > 640);
  }
  window.addEventListener("scroll", onScroll, { passive: true });

  /* ---------- 2. Back-to-top button ---------- */
  function mountTopButton() {
    topBtn = document.createElement("button");
    topBtn.type = "button";
    topBtn.className = "n-top-btn no-print";
    topBtn.setAttribute("aria-label", "Back to top");
    topBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 15 12 9 6 15"></polyline></svg>';
    topBtn.addEventListener("click", function () {
      window.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" });
    });
    document.body.appendChild(topBtn);
    onScroll();
  }

  /* ---------- 3. Sliding indicator for the view-mode tabs ---------- */
  function mountViewIndicator() {
    var sw = $(".view-switcher");
    if (!sw) return;
    var ind = document.createElement("span");
    ind.className = "n-view-indicator";
    sw.insertBefore(ind, sw.firstChild);

    var first = true;
    function place() {
      var active = $(".view-btn.active", sw);
      if (!active || !active.offsetWidth) return;
      if (first) { ind.style.transition = "none"; }
      ind.style.width = active.offsetWidth + "px";
      ind.style.height = active.offsetHeight + "px";
      ind.style.transform = "translate(" + active.offsetLeft + "px," + active.offsetTop + "px)";
      if (first) { void ind.offsetWidth; ind.style.transition = ""; first = false; }
      sw.classList.add("has-indicator");
    }
    place();

    var mo = new MutationObserver(place);
    $$(".view-btn", sw).forEach(function (b) { mo.observe(b, { attributes: true, attributeFilter: ["class"] }); });
    window.addEventListener("resize", function () { first = true; place(); });
    window.addEventListener("north:ready", function () { first = true; place(); });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { first = true; place(); });
  }

  /* ---------- 4. Click ripple ---------- */
  function mountRipples() {
    var sel = ".btn, .unit-pill-btn, .btn-share-email, .btn-restart-saving, .btn-reset-cols, .btn-return-live, .view-btn";
    document.addEventListener("pointerdown", function (e) {
      var btn = e.target.closest && e.target.closest(sel);
      if (!btn || btn.disabled || reduceMotion) return;
      var cs = getComputedStyle(btn);
      if (cs.position === "static") return;           // never alter layout
      var r = btn.getBoundingClientRect();
      var size = Math.max(r.width, r.height) * 2;
      var dot = document.createElement("span");
      dot.className = "n-ripple";
      dot.style.width = dot.style.height = size + "px";
      dot.style.left = (e.clientX - r.left - size / 2) + "px";
      dot.style.top = (e.clientY - r.top - size / 2) + "px";
      if (cs.overflow !== "hidden") btn.style.overflow = "hidden";
      btn.appendChild(dot);
      setTimeout(function () { dot.remove(); }, 700);
    }, { passive: true });
  }

  /* ---------- 5. KPI cards: cursor spotlight ---------- */
  function mountKpiSpotlight() {
    var strip = $("#execKpiStrip");
    if (!strip) return;
    strip.addEventListener("pointermove", function (e) {
      var card = e.target.closest && e.target.closest(".exec-kpi-card");
      if (!card) return;
      var r = card.getBoundingClientRect();
      card.style.setProperty("--mx", (e.clientX - r.left) + "px");
      card.style.setProperty("--my", (e.clientY - r.top) + "px");
    }, { passive: true });
  }

  /* ---------- 6. KPI numbers count up whenever they change ---------- */
  function mountCountUp() {
    var ids = ["kpiTotalWorks", "kpiRevCost", "kpiGrant", "kpiTotExp", "kpiPendBill"];
    var NUM = /^\d[\d,]*(\.\d+)?$/;
    var runners = [];

    ids.forEach(function (id) {
      var node = document.getElementById(id);
      if (!node) return;
      var running = null;
      var lastWritten = null;      // text we wrote ourselves (MutationObserver callbacks arrive late)
      var trueText = node.textContent.trim();   // the real value last set by app.js

      function animate() {
        var finalText = trueText;
        if (!NUM.test(finalText) || reduceMotion) return;

        var decimals = (finalText.split(".")[1] || "").length;
        var target = parseFloat(finalText.replace(/,/g, ""));
        if (!isFinite(target) || target === 0) return;

        if (running) cancelAnimationFrame(running);
        var dur = 1000, t0 = performance.now();

        function fmt(v) {
          return v.toLocaleString("en-IN", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
        }
        function step(now) {
          var p = Math.min(1, (now - t0) / dur);
          var eased = 1 - Math.pow(1 - p, 4);
          lastWritten = p < 1 ? fmt(target * eased) : finalText;
          node.textContent = lastWritten;                               // always lands on the exact original text
          if (p < 1) running = requestAnimationFrame(step);
          else running = null;
        }
        running = requestAnimationFrame(step);
      }
      runners.push(animate);

      new MutationObserver(function () {
        var t = node.textContent.trim();
        if (t === lastWritten) return;          // our own animation frame, ignore
        trueText = t;
        animate();
      })
        .observe(node, { childList: true, characterData: true, subtree: true });
    });

    // Values usually land while the splash is still covering the page — replay once it lifts.
    window.addEventListener("north:ready", function () {
      setTimeout(function () { runners.forEach(function (fn) { fn(); }); }, 500);
    });
  }

  /* ---------- 7. Table rows fade in after each (re)render ---------- */
  function mountRowReveal() {
    var body = $("#abstractBody");
    if (!body || reduceMotion) return;
    var mo = new MutationObserver(function () {
      var a = document.activeElement;
      if (a && /^(INPUT|TEXTAREA)$/.test(a.tagName)) return;      // don't flicker while typing in a search box
      var rows = body.rows;
      var n = Math.min(rows.length, 28);
      for (var i = 0; i < n; i++) {
        rows[i].style.setProperty("--r", i);
        rows[i].classList.remove("n-row-in");
        void rows[i].offsetWidth;
        rows[i].classList.add("n-row-in");
      }
    });
    mo.observe(body, { childList: true });
  }

  /* ---------- boot ---------- */
  function boot() {
    mountTopButton();
    mountViewIndicator();
    mountRipples();
    mountKpiSpotlight();
    mountCountUp();
    mountRowReveal();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
