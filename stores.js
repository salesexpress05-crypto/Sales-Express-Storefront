(function () {
  "use strict";
  var grid = document.getElementById("stores-grid"); if (!grid) return;
  var status = document.getElementById("stores-status"), more = document.getElementById("stores-more"), search = document.getElementById("stores-search");
  var safeId = /^(?:s_[a-f0-9]{32}|[A-Za-z0-9_-]{20,128})$/, imgOk = /^data:image\/(?:png|jpe?g|webp);base64,[A-Za-z0-9+\/=]+$/;
  var PAGE = 24, items = [], lastKey = null, done = false, loading = false, started = false;
  function base() { return String(window.firebaseDatabaseUrl || "").replace(/\/$/, ""); }
  function say(t) { status.textContent = t; status.hidden = !t; }
  function card(s) {
    var a = document.createElement("a"); a.className = "store-card"; a.href = "?store=" + encodeURIComponent(s.key);
    var logo = document.createElement("span"); logo.className = "store-logo";
    if (s.logo) { var i = document.createElement("img"); i.src = s.logo; i.alt = ""; i.loading = "lazy"; i.decoding = "async"; logo.append(i); }
    else logo.textContent = (s.name || "?").trim().charAt(0);
    var n = document.createElement("strong"); n.textContent = s.name;
    var go = document.createElement("small"); go.textContent = "زيارة المتجر ←";
    a.append(logo, n, go); return a;
  }
  function render() {
    var q = search.value.trim().toLocaleLowerCase("ar"); grid.textContent = "";
    var list = items.filter(function (s) { return !q || s.name.toLocaleLowerCase("ar").indexOf(q) > -1; });
    list.forEach(function (s) { grid.append(card(s)); });
    if (!list.length) say(items.length ? "لا توجد نتائج مطابقة للبحث." : (done ? "لا توجد متاجر معروضة حاليًا." : "")); else say("");
    more.hidden = done;
  }
  function load() {
    if (loading || done || !base()) return; loading = true; more.disabled = true;
    var url = base() + "/storefrontDirectory.json?orderBy=%22%24key%22&limitToFirst=" + (PAGE + (lastKey ? 1 : 0)) + (lastKey ? "&startAt=" + encodeURIComponent(JSON.stringify(lastKey)) : "");
    fetch(url, { headers: { Accept: "application/json" }, cache: "no-store" }).then(function (r) {
      if (!r.ok) { var e = new Error("status " + r.status); e.code = r.status; throw e; } return r.json();
    }).then(function (data) {
      var keys = Object.keys(data || {}).sort();
      if (lastKey && keys[0] === lastKey) keys.shift();
      if (keys.length < PAGE) done = true;
      keys.forEach(function (k) {
        var v = data[k]; lastKey = k;
        if (!safeId.test(k) || !v || typeof v.name !== "string" || !v.name.trim() || v.hidden === true) return;
        items.push({ key: k, name: v.name.trim().slice(0, 80), logo: typeof v.logo === "string" && imgOk.test(v.logo) ? v.logo : "" });
      });
      render();
    }).catch(function (e) { if (e && (e.code === 401 || e.code === 403)) { done = true; more.hidden = true; say("قائمة المتاجر ستظهر هنا قريبًا."); } else { say("تعذر تحميل قائمة المتاجر الآن. حاول مرة أخرى بعد قليل."); done = false; more.hidden = false; } })
      .then(function () { loading = false; more.disabled = false; });
  }
  function start() { if (!started) { started = true; load(); } }
  search.addEventListener("input", render); more.addEventListener("click", load);
  if ("IntersectionObserver" in window) { new IntersectionObserver(function (e, o) { if (e[0].isIntersecting) { start(); o.disconnect(); } }, { rootMargin: "300px" }).observe(grid); }
  else start();
  document.querySelectorAll('a[href="#stores"]').forEach(function (a) { a.addEventListener("click", start); });
})();
