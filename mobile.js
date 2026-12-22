/* WhatsApp sharing + phone defaults. Never changes report data. */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };

  if (window.isPhoneLayout()) {
    document.documentElement.classList.add("lite");
    $("btnToggleFilters").click();               // filters start closed
    var ps = $("pageSizeSelect");                 // fewer rows in Complete Details
    ps.insertBefore(new Option("50", "50"), ps.firstChild);
    ps.value = "50";
    COMPLETE_PAGE_SIZE = "50";
  }

  var back = document.createElement("div");
  back.className = "wa-back no-print";
  back.hidden = true;
  back.innerHTML =
    '<div class="wa-sheet" role="dialog" aria-modal="true" aria-label="Share on WhatsApp">' +
    '<h3>Share on WhatsApp</h3>' +
    '<button type="button" data-kind="pdf">Prepare PDF</button>' +
    '<button type="button" data-kind="xlsx">Prepare Excel</button>' +
    '<a id="waText" target="_blank" rel="noopener">Send text summary</a>' +
    '<p class="wa-status" role="status"></p>' +
    '<button type="button" class="wa-go" hidden></button>' +
    '<button type="button" class="wa-close">Close</button></div>';
  document.body.appendChild(back);

  var status = back.querySelector(".wa-status"), go = back.querySelector(".wa-go");
  var file = null, job = 0;

  function reportDate() {
    var s = $("historyDateSelect");
    return s.value === "LIVE" ? "Live data, " + new Date().toLocaleDateString("en-IN") : s.options[s.selectedIndex].text;
  }
  function viewName() {
    var b = document.querySelector(".view-btn.active");
    return b ? b.textContent.trim() : "Abstract";
  }
  function summary() {
    var v = function (id) { return $(id).textContent.trim(); };
    var u = document.querySelector("[data-kpi-unit]").textContent.trim();
    return [
      "*ಉತ್ತರ ವಲಯ, ವಿಜಯಪುರ — ಪ್ರಗತಿ ವರದಿ 2026-27*",
      reportDate(),
      "Filter: " + v("currentlyShowing"),
      "",
      "ಒಟ್ಟು ಕಾಮಗಾರಿಗಳು: " + v("kpiTotalWorks"),
      "ಪರಿಷ್ಕೃತ ಅಂದಾಜು: " + v("kpiRevCost") + " " + u,
      "2026-27 ಅನುದಾನ: " + v("kpiGrant") + " " + u,
      "ಒಟ್ಟಾರೆ ವೆಚ್ಚ: " + v("kpiTotExp") + " " + u,
      "ಬಾಕಿ ಬಿಲ್: " + v("kpiPendBill") + " " + u,
      "",
      location.origin + location.pathname
    ].join("\n");
  }
  function reset() { job++; file = null; go.hidden = true; status.textContent = ""; }

  async function prepare(kind) {
    reset();
    var mine = job;
    status.textContent = "Preparing file…";
    try {
      var blob, ext, type;
      if (kind === "pdf") {
        var b64 = await window.__buildAbstractPdf({
          forEmail: false,
          title: "ಸಣ್ಣ ನೀರಾವರಿ ಮತ್ತು ಅಂತರ್ಜಲ ಅಭಿವೃದ್ಧಿ ಇಲಾಖೆ — ಉತ್ತರ ವಲಯ, ವಿಜಯಪುರ (2026-27)",
          subtitle: "View: " + viewName() + " • " + reportDate() + " • Filter: " + $("currentlyShowing").textContent,
          onProgress: function (m) { if (mine === job) status.textContent = m; }
        });
        blob = new Blob([Uint8Array.from(atob(b64), function (c) { return c.charCodeAt(0); })]);
        ext = "pdf"; type = "application/pdf";
      } else {
        var wb = window.buildFormattedExcelWorkbook().wb;
        blob = new Blob([XLSX.write(wb, { bookType: "xlsx", type: "array" })]);
        ext = "xlsx"; type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
      }
      if (mine !== job) return;
      file = new File([blob], "North_Zone_" + viewName().replace(/\W+/g, "_") + "." + ext, { type: type });
      var canShare = navigator.canShare && navigator.canShare({ files: [file] });
      status.textContent = canShare ? "Ready. Tap below and choose WhatsApp." : "This browser can’t attach files directly. Download, then attach in WhatsApp.";
      go.textContent = canShare ? "Send file" : "Download file";
      go.hidden = false;
    } catch (e) {
      if (mine === job) status.textContent = "Could not prepare the file: " + (e.message || e);
    }
  }

  go.addEventListener("click", function () {
    if (!file) return;
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: file.name }).catch(function (e) {
        if (e.name !== "AbortError") status.textContent = "Sharing failed: " + e.message;
      });
      return;
    }
    var a = document.createElement("a");
    a.href = URL.createObjectURL(file); a.download = file.name; a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
  });

  back.addEventListener("click", function (e) {
    if (e.target === back || e.target.closest(".wa-close")) { back.hidden = true; reset(); return; }
    var k = e.target.getAttribute("data-kind");
    if (k) prepare(k);
  });
  $("btnShareWa").addEventListener("click", function () {
    reset();
    $("waText").href = "https://wa.me/?text=" + encodeURIComponent(summary());
    back.hidden = false;
  });
})();
