(function () {
  "use strict";
  // Preview prices: Latin digits, two decimals, same as the shop page.
  function money(v) { return Number(v || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  var grid = document.getElementById("stores-grid"); if (!grid) return;
  var status = document.getElementById("stores-status"), more = document.getElementById("stores-more"), search = document.getElementById("stores-search");
  var catSel = document.getElementById("stores-cat"), sortSel = document.getElementById("stores-sort"), countEl = document.getElementById("stores-count"), reset = document.getElementById("stores-reset");
  var areaSel = document.getElementById("stores-area");
  var chipsEl = document.getElementById("stores-chips");
  // Test-named categories are scaffolding from setup, never a shopper filter.
  function isTestCat(n) { var v = String(n || "").trim(); return !v || /^(تست|test|تجريب|dummy|asdf|qwe|xxx)/i.test(v) || /(^|\s)تست\s*\d*$/.test(v); }
  var recentEl = document.getElementById("stores-recent");
  var psearchEl = document.getElementById("stores-psearch");
  // Cross-store product search: heavy per-store payloads, so it only runs on explicit request (v5.28).
  var prodCache = {}, psRunning = false, psQuery = "", psRows = null;
  function normQ(v) { return norm(v).toLocaleLowerCase("ar"); }
  function priceTag(v) {
    var d = v && v.discountPrice, p = v && v.price;
    var n = (d !== undefined && d !== null && String(d).trim() !== "") ? d : p;
    return /^[0-9]+(?:\.[0-9]+)?$/.test(String(n == null ? "" : n).trim()) ? String(n).trim() + " جنيه" : "";
  }
  function renderPSearch() {
    if (!psearchEl) return;
    var q = search.value.trim();
    psearchEl.textContent = "";
    if (!q) { psearchEl.hidden = true; psQuery = ""; psRows = null; return; }
    psearchEl.hidden = false;
    if (psRunning && psRows && psRows.length) {
      renderPSearchRows(q);
      psearchEl.append(el("p", "stores-psearch-status", "بيدوّر في باقي المتاجر…"));
      return;
    }
    if (psRunning) {
      var sk = el("div", "stores-psearch-store stores-psearch-skel"); sk.setAttribute("aria-hidden", "true");
      var skName = el("div", "sk-line"); skName.style.maxWidth = "140px";
      var sk1 = el("div", "sk-line"), sk2 = el("div", "sk-line short");
      sk.append(skName, sk1, sk2);
      psearchEl.append(el("p", "stores-psearch-status", "بيدوّر في منتجات كل المتاجر…"), sk);
      return;
    }
    if (psRows && psQuery === q) { renderPSearchRows(q); return; }
    var btn = el("button", "stores-psearch-btn", "ابحث عن «" + q.slice(0, 40) + "» في منتجات كل المتاجر");
    btn.type = "button";
    btn.addEventListener("click", function () { runPSearch(q); });
    psearchEl.append(btn);
  }
  function runPSearch(q) {
    if (psRunning || !items.length) return;
    psRunning = true; psQuery = q; psRows = null; renderPSearch(); render();
    var nq = normQ(q);
    var matchRow = function (s, prods) {
      return { s: s, prods: prods, matches: prods ? prods.filter(function (p) { return normQ(p.name + " " + p.cat + " " + p.code).indexOf(nq) > -1; }) : null };
    };
    var fetchOne = function (s) {
      if (prodCache[s.key] !== undefined) return Promise.resolve(matchRow(s, prodCache[s.key]));
      return get("storefrontPublic/" + encodeURIComponent(s.key) + "/products.json").then(function (data) {
        var arr = [];
        if (data && typeof data === "object") Object.keys(data).forEach(function (pk) {
          var v = data[pk]; if (!v || typeof v !== "object" || v.visible === false) return;
          var imgs = Array.isArray(v.images) ? v.images.filter(function (x) { return typeof x === "string" && (imgOk.test(x) || isMediaPath(x)); }) : [];
          var full = Number(v.price || 0), sale = Number(v.discountPrice || 0);
          arr.push({ key: pk, code: str(v.code, 40), name: str(v.name, 90), cat: str(v.categoryName, 40), tag: priceTag(v), img: imgs[0] || "", full: full, sale: sale > 0 ? sale : 0, off: full > 0 && sale > 0 && sale < full ? Math.round((1 - sale / full) * 100) : 0 });
        });
        prodCache[s.key] = arr; return matchRow(s, arr);
      }).catch(function () { prodCache[s.key] = null; return matchRow(s, null); });
    };
    // v5.255: four shops at a time instead of all of them at once. One catalogue is about 400 KB and Firebase does not
    // compress it, so opening twenty at once on a phone froze the tab while every response was parsed at the same moment.
    // Results now appear as each group lands, and the order of the shops is unchanged.
    var GROUP = 4, rows = [], next = 0;
    function publish() {
      psRows = rows.map(function (r) { return { s: r.s, matches: r.matches }; });
      renderPSearch(); render();
    }
    (function pump() {
      if (next >= items.length) { psRunning = false; publish(); return; }
      var group = items.slice(next, next + GROUP); next += GROUP;
      Promise.all(group.map(fetchOne)).then(function (part) { rows = rows.concat(part); publish(); pump(); }, function () { publish(); pump(); });
    })();
  }
  function psTotals() {
    var t = { total: 0, withMatch: 0, failed: 0 };
    (psRows || []).forEach(function (r) { if (r.matches === null) { t.failed++; return; } if (r.matches.length) { t.withMatch++; t.total += r.matches.length; } });
    return t;
  }
  function renderPSearchRows(q) {
    var t = psTotals(), total = t.total, withMatch = t.withMatch, failed = t.failed;
    var head = el("div", "stores-psearch-head");
    head.append(el("span", "", total ? ("لقينا " + total + " منتج مطابق في " + withMatch + (withMatch === 1 ? " متجر" : " متاجر") + (failed ? " (تعذّر فحص " + failed + ")" : "")) : ("مفيش منتجات مطابقة لـ«" + q.slice(0, 40) + "»" + (failed ? " - وتعذّر فحص " + failed + " متجر" : ""))));
    var close = el("button", "stores-psearch-close", "إغلاق"); close.type = "button";
    close.addEventListener("click", function () { psRows = null; renderPSearch(); render(); });
    head.append(close);
    var group = el("div", "stores-psearch-group");
    group.append(head);
    psRows.forEach(function (r) {
      if (!r.matches || !r.matches.length) return;
      var box = el("div", "stores-psearch-store");
      var h = el("a", "stores-psearch-name", r.s.name);
      h.href = "?store=" + encodeURIComponent(r.s.key);
      box.append(h);
      r.matches.slice(0, 4).forEach(function (p) {
        var a = el("a", "stores-psearch-prod");
        a.href = "?store=" + encodeURIComponent(r.s.key) + "&p=" + encodeURIComponent(p.key || p.code);
        var thumb = el("span", "psr-thumb");
        if (p.img) { var im = document.createElement("img"); im.src = mediaSrc(p.img); im.alt = ""; im.loading = "lazy"; im.decoding = "async"; thumb.append(im); }
        else thumb.textContent = (p.name || "?").trim().charAt(0);
        var body = el("span", "psr-body");
        body.append(el("span", "psr-name", p.name || p.code));
        var prices = el("span", "psr-prices");
        if (p.sale) { prices.append(el("b", "", money(p.sale) + " جنيه")); if (p.full > p.sale) prices.append(el("s", "", money(p.full))); }
        else if (p.full) prices.append(el("b", "", money(p.full) + " جنيه"));
        if (p.off) prices.append(el("span", "psr-off", "خصم " + p.off + "%"));
        a.append(thumb, body, prices);
        box.append(a);
      });
      if (r.matches.length > 3) box.append(el("span", "stores-psearch-more", "+" + (r.matches.length - 3) + " نتيجة تانية جوه المتجر"));
      group.append(box);
    });
    psearchEl.append(group);
  }
  var RECENT_KEY = "sales-express-recent-stores";
  function readRecentStores() {
    try {
      var data = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
      if (!Array.isArray(data)) return [];
      return data.filter(function (r) { return r && safeId.test(String(r.k || "")) && typeof r.n === "string" && r.n.trim(); }).slice(0, 8);
    } catch (e) { return []; }
  }
  function renderRecentStores() {
    if (!recentEl) return;
    var rows = readRecentStores();
    recentEl.textContent = "";
    if (!rows.length) { recentEl.hidden = true; return; }
    recentEl.hidden = false;
    recentEl.append(el("span", "stores-recent-label", "زرتها مؤخرًا"));
    var list = el("div", "stores-recent-list");
    rows.forEach(function (r) {
      var a = el("a", "stores-recent-chip", r.n.trim().slice(0, 40));
      a.href = "?store=" + encodeURIComponent(r.k);
      list.append(a);
    });
    var clear = el("button", "stores-recent-clear", "مسح"); clear.type = "button";
    clear.addEventListener("click", function () { try { localStorage.removeItem(RECENT_KEY); } catch (e) {} renderRecentStores(); });
    recentEl.append(list, clear);
  }
  function arCount(n) { if (n === 1) return "متجر واحد"; if (n === 2) return "متجران"; if (n >= 3 && n <= 10) return n + " متاجر"; return n + " متجرًا"; }
  // The counted noun follows the last two digits: 3-10 plural, 11-99 accusative singular, everything
  // else singular, so 1001 منتج and 6 أقسام are both right and 6 قسم never appears.
  var PRODUCT_WORD = { one: "منتج واحد", two: "منتجان", few: "منتجات", many: "منتجًا", single: "منتج" };
  var CATEGORY_WORD = { one: "قسم واحد", two: "قسمان", few: "أقسام", many: "قسمًا", single: "قسم" };
  function countAr(n, w) {
    var r = Math.abs(Number(n) || 0) % 100;
    if (n === 1) return w.one;
    if (n === 2) return w.two;
    if (r >= 3 && r <= 10) return n + " " + w.few;
    if (r >= 11 && r <= 99) return n + " " + w.many;
    return n + " " + w.single;
  }
  var safeId = /^(?:s_[a-f0-9]{32}|[A-Za-z0-9_-]{20,128})$/, imgOk = /^data:image\/(?:png|jpe?g|webp);base64,[A-Za-z0-9+\/=]+$/;
  /* Same media contract as storefront.js: a picture extracted to media/<hash>.<ext> is preferred,
     the inline base64 stays as the fallback so an untouched store renders as it always did. */
  var MEDIA = {}, mediaPending = null;
  function isMediaPath(v) { return typeof v === "string" && /^media\/[a-z0-9]{8,64}\.(?:jpe?g|png|webp)$/i.test(v); }
  function mediaKeyOf(v) { var c = v.indexOf(","); return v.length + ":" + v.slice(c + 1, c + 41); }
  function mediaSrc(v) {
    if (typeof v !== "string" || !v) return "";
    if (isMediaPath(v)) return v;
    if (!imgOk.test(v)) return "";
    return MEDIA[mediaKeyOf(v)] || v;
  }
  function loadMedia() {
    if (mediaPending) return mediaPending;
    mediaPending = fetch("media/manifest.json", { headers: { Accept: "application/json" } }).then(function (r) {
      return r.ok ? r.json() : null;
    }).then(function (d) {
      var map = (d && d.images) || {};
      Object.keys(map).forEach(function (k) { var p = typeof map[k] === "string" ? map[k] : map[k] && map[k].path; if (isMediaPath(p)) MEDIA[k] = p; });
      return MEDIA;
    }).catch(function () { return MEDIA; });
    return mediaPending;
  }
  var PAGE = 24, items = [], lastKey = null, done = false, loading = false, started = false, failed = false;
  var WA_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11.6a8 8 0 0 1-11.8 7L4 20l1.4-4A8 8 0 1 1 20 11.6Z"></path><path d="M9 8.5c.6 2.6 2 4 4.5 4.8l1-1.2 2 .9c-.2 1.3-1.3 2.1-2.5 2-3.8-.4-6.6-3.1-7.2-6.8-.2-1.2.7-2.4 2-2.5l.8 2z"></path></svg>';
  var SHARE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l4 4m-4-4-4 4m4-4v11"></path><path d="M5 12v7h14v-7"></path></svg>';
  // Same normalization as the store page: Egyptian local numbers become international wa.me targets.
  function waNumber(raw) {
    var d = String(raw || "").replace(/[^0-9]/g, "");
    if (!d) return "";
    if (d.indexOf("00") === 0) d = d.slice(2);
    if (d.charAt(0) === "0") d = "20" + d.replace(/^0+/, "");
    return d.length >= 10 && d.length <= 15 ? d : "";
  }
  function base() { return String(window.firebaseDatabaseUrl || "").replace(/\/$/, ""); }
  function say(t) { status.textContent = t; status.hidden = !t; }
  function get(path) {
    return fetch(base() + "/" + path, { headers: { Accept: "application/json" }, cache: "no-store" }).then(function (r) { if (!r.ok) { var e = new Error("status " + r.status); e.code = r.status; throw e; } return r.json(); });
  }
  function safe(p) { return get(p).catch(function (e) { if (e && (e.code === 401 || e.code === 403)) throw e; return null; }); }
  function str(v, n) { return typeof v === "string" ? v.trim().slice(0, n) : ""; }
function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; }
  // The store address is free text written by the merchant ("الزمالك 35 ابو الفدا"), so the area is
  // matched against the names Egyptian shops actually use instead of guessing from the first word.
  var AREAS = ["الزمالك","المعادي","مدينة نصر","مصر الجديدة","وسط البلد","شبرا","المهندسين","الدقي","العجوزة","الهرم","فيصل","حلوان","التجمع الخامس","التجمع الأول","الرحاب","مدينتي","الشيخ زايد","٦ أكتوبر","6 أكتوبر","حدائق الأهرام","شبرا الخيمة","عين شمس","المرج","السلام","العبور","بلبيس","القاهرة","الجيزة","الإسكندرية","المنصورة","طنطا","الزقازيق","بنها","دمياط","بورسعيد","الإسماعيلية","السويس","الفيوم","بني سويف","المنيا","أسيوط","سوهاج","قنا","الأقصر","أسوان","الغردقة","شرم الشيخ","مرسى مطروح"];
  function norm(v) { return String(v || "").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/[ىي]/g, "ي").replace(/\s+/g, " ").trim(); }
  function areaOf(addr) {
    if (!addr || /^https?:\/\//i.test(addr)) return "";
    var text = norm(addr);
    for (var i = 0; i < AREAS.length; i++) { if (text.indexOf(norm(AREAS[i])) > -1) return AREAS[i]; }
    return "";
  }
  function place(addr) {
    if (!addr) return "";
    if (/^https?:\/\//i.test(addr)) return "الموقع على الخريطة";
    return addr.length > 48 ? addr.slice(0, 46) + "…" : addr;
  }
  function ago(iso) {
    var t = Date.parse(iso); if (!t) return ""; var d = Math.floor((Date.now() - t) / 864e5);
    if (d < 1) return "اليوم"; if (d === 1) return "أمس"; if (d < 30) return "منذ " + d + " يومًا";
    var m = Math.floor(d / 30); return m < 12 ? "منذ " + m + " شهرًا" : "منذ أكثر من سنة";
  }
  function safeLogo(value) {
    var v = String(value || "").trim();
    if (!v) return false;
    if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(v)) return true;
    if (isMediaPath(v)) return true;
    try { var u = new URL(v, location.href); return u.protocol === "https:"; } catch (e) { return false; }
  }
  function card(s) {
    var a = el("a", "store-card"); a.href = "?store=" + encodeURIComponent(s.key); a.setAttribute("aria-label", "زيارة متجر " + s.name);
    var cover = el("div", "store-cover"); cover.setAttribute("aria-hidden", "true");
    cover.append(el("span", "store-cover-mark", (s.name || "?").trim().charAt(0)));
    var logo = el("span", "store-logo");
    if (safeLogo(s.logo)) { var i = document.createElement("img"); i.src = mediaSrc(s.logo); logo.style.setProperty("--logo-url", "url(" + JSON.stringify(mediaSrc(s.logo)) + ")"); i.alt = ""; i.loading = "lazy"; i.decoding = "async"; logo.append(i); } else logo.textContent = (s.name || "?").trim().charAt(0);
    var meta = el("div", "store-meta");
    meta.append(el("strong", "", s.name));
    if (s.closed) meta.append(el("span", "store-closed-tag", "مقفول مؤقتًا"));
    // The timestamp is parsed once. A directory node written without updatedAtUtc, or with a value that is not a
    // date, draws no «محدّث» badge and no «آخر تحديث» line - never a badge or a line with nothing in it.
    var updated = Date.parse(s.updated);
    if (updated && Date.now() - updated < 7 * 864e5) meta.append(el("span", "store-new", "محدّث"));
    var facts = el("div", "store-facts");
    // Arabic counts the noun, not just the number: 1 منتج واحد, 2 منتجان, 3-10 منتجات, 11-99 منتجًا,
    // and 100 / 1001 take the plain singular again. "6 قسم" reads wrong on a merchant's card.
    if (s.count !== null) facts.append(el("span", "", countAr(s.count, PRODUCT_WORD)));
    if (s.cats.length) facts.append(el("span", "", countAr(s.cats.length, CATEGORY_WORD)));
    if (facts.childNodes.length) meta.append(facts);
    if (s.cats.length) { var chips = el("div", "store-chips"); s.cats.slice(0, 3).forEach(function (c) { chips.append(el("span", "", c)); }); if (s.cats.length > 3) chips.append(el("span", "more", "+" + (s.cats.length - 3))); meta.append(chips); }
    var p = place(s.address); if (p) meta.append(el("small", "store-place", p));
    var updAgo = ago(s.updated);
    if (updAgo) meta.append(el("small", "store-upd", "آخر تحديث " + updAgo));
    var wa = waNumber(s.phone);
    var acts = null;
    if (wa) {
      var wb = el("button", "store-wa"); wb.type = "button";
      wb.setAttribute("aria-label", "تواصل مع " + s.name + " عبر واتساب");
      wb.innerHTML = WA_ICON;
      wb.append(document.createTextNode("واتساب"));
      wb.addEventListener("click", function (ev) {
        ev.preventDefault(); ev.stopPropagation();
        window.open("https://wa.me/" + wa + "?text=" + encodeURIComponent("مرحباً " + s.name + "، أريد الاستفسار عن منتجاتكم"), "_blank", "noopener");
      });
      acts = el("div", "store-acts"); acts.append(wb);
    }
    var sh = el("button", "store-share"); sh.type = "button";
    sh.setAttribute("aria-label", "مشاركة رابط متجر " + s.name);
    sh.innerHTML = SHARE_ICON;
    var shLabel = el("span", "", "مشاركة"); sh.append(shLabel);
    sh.addEventListener("click", function (ev) {
      ev.preventDefault(); ev.stopPropagation();
      var url = location.origin + location.pathname + "?store=" + encodeURIComponent(s.key);
      function copied() { shLabel.textContent = "تم نسخ الرابط"; setTimeout(function () { shLabel.textContent = "مشاركة"; }, 1800); }
      if (navigator.share) { navigator.share({ title: s.name, url: url }).catch(function () {}); return; }
      if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(url).then(copied, function () {}); }
    });
    if (!acts) acts = el("div", "store-acts");
    acts.append(sh); meta.append(acts);
    var go = el("span", "store-go", "زيارة المتجر ←");
    a.append(cover, logo, meta, go); return a;
  }
  function skeletons() { grid.textContent = ""; for (var i = 0; i < 4; i++) { var s = el("div", "store-card skeleton"); s.setAttribute("aria-hidden", "true"); s.append(el("span", "store-logo"), el("div", "sk-line"), el("div", "sk-line short")); grid.append(s); } }
  function view() {
    var q = norm(search.value).toLocaleLowerCase("ar"), cat = catSel.value, so = sortSel.value;
    var area = areaSel ? areaSel.value : "";
    var list = items.filter(function (s) {
      var hay = norm(s.name + " " + s.cats.join(" ") + " " + s.address).toLocaleLowerCase("ar");
      return (!q || hay.indexOf(q) > -1) && (!cat || s.cats.indexOf(cat) > -1) && (!area || s.area === area);
    });
    list.sort(function (x, y) {
      if (so === "products") return (y.count || 0) - (x.count || 0) || x.name.localeCompare(y.name, "ar");
      if (so === "name") return x.name.localeCompare(y.name, "ar");
      // Newest first. A shop with no readable timestamp sorts after every shop that has one, not to a random place.
      return (Date.parse(y.updated) || 0) - (Date.parse(x.updated) || 0) || x.name.localeCompare(y.name, "ar");
    });
    return list;
  }
  function fillCats() {
    var cur = catSel.value, set = {}; items.forEach(function (s) { s.cats.forEach(function (c) { set[c] = (set[c] || 0) + 1; }); });
    var names = Object.keys(set).sort(function (a, b) { return a.localeCompare(b, "ar"); });
    catSel.textContent = ""; var o = el("option", "", "كل الأقسام"); o.value = ""; catSel.append(o);
    names.forEach(function (n) { var x = el("option", "", n); x.value = n; catSel.append(x); });
    catSel.value = names.indexOf(cur) > -1 ? cur : "";
    catSel.disabled = !names.length;
  }
  function fillAreas() {
    if (!areaSel) return;
    var cur = areaSel.value, set = {};
    items.forEach(function (s) { if (s.area) set[s.area] = (set[s.area] || 0) + 1; });
    var names = Object.keys(set).sort(function (a, b) { return set[b] - set[a] || a.localeCompare(b, "ar"); });
    areaSel.textContent = ""; var o = el("option", "", "كل المناطق"); o.value = ""; areaSel.append(o);
    names.forEach(function (n) { var x = el("option", "", n + " (" + set[n] + ")"); x.value = n; areaSel.append(x); });
    areaSel.value = names.indexOf(cur) > -1 ? cur : "";
    // One area is not a filter: only offer it when there is something to choose between.
    areaSel.disabled = names.length < 2;
    areaSel.hidden = names.length < 2;
  }
  function renderChips() {
    if (!chipsEl) return;
    // A search narrows the grid but not the category counts: dim the row so the numbers do not
    // read as the answer to a search that found nothing, while the chips stay usable.
    chipsEl.classList.toggle("is-search", !!search.value.trim());
    var set = {};
    items.forEach(function (s) { s.cats.forEach(function (c) { set[c] = (set[c] || 0) + 1; }); });
    var names = Object.keys(set).sort(function (a, b) { return set[b] - set[a] || a.localeCompare(b, "ar"); }).slice(0, 10);
    var appMode = document.body.classList.contains("app-mode");
    if (names.length < 2 && !appMode) { chipsEl.hidden = true; chipsEl.textContent = ""; return; }
    if (names.length < 1 && appMode) { chipsEl.hidden = false; chipsEl.textContent = ""; chipsEl.append(chip("كل المتاجر", "", items.length)); return; }
    var cur = catSel.value;
    chipsEl.textContent = ""; chipsEl.hidden = false;
    function chip(label, value, count) {
      var b = el("button", "stores-chip", label); b.type = "button";
      b.setAttribute("aria-pressed", value === cur ? "true" : "false");
      // The badge is its own element, but its text still runs into a label that ends in a digit
      // ("تست1" + 1). Name the button explicitly so the label and the count never touch.
      if (count !== undefined) { var n = el("b", "", String(count)); n.setAttribute("aria-hidden", "true"); b.append(n); }
      b.setAttribute("aria-label", count === undefined ? label : label + "، " + count + " متجر");
      b.addEventListener("click", function () { catSel.value = value; render(); });
      return b;
    }
    chipsEl.append(chip("كل المتاجر", "", items.length));
    names.forEach(function (n) { chipsEl.append(chip(n, n, set[n])); });
  }
function makeClickable(card) {
    card.classList.add("is-clickable"); card.setAttribute("tabindex", "0");
    function open() { var link = card.querySelector("a"); if (link) link.click(); }
    card.addEventListener("click", function (ev) { if (ev.target.closest("a,button")) return; open(); });
    card.addEventListener("keydown", function (ev) { if (ev.target !== card) return; if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); open(); } });
  }
  function render() {
    grid.textContent = ""; var list = view(); list.forEach(function (s) { var c = card(s); makeClickable(c); grid.append(c); });
    var filtered = !!(search.value.trim() || catSel.value || (areaSel && areaSel.value));
    reset.hidden = !filtered;
    // While product results are open, the counter and the grid state describe the product search, never an empty store list.
    var psOpen = !!((psRows || psRunning) && psQuery === search.value.trim());
    if (psOpen) {
      var t = psTotals();
      countEl.textContent = (psRunning && !psRows) ? "بندوّر في منتجات المتاجر…" : (t.total ? ("نتايج المنتجات: " + t.total + " في " + t.withMatch + (t.withMatch === 1 ? " متجر" : " متاجر")) : "مفيش منتجات مطابقة في المتاجر");
    } else {
      countEl.textContent = items.length ? (filtered ? (list.length ? arCount(list.length) + " من " + items.length : "") : arCount(items.length)) : "";
    }
    var al = document.getElementById("stores-appline-text");
    if (al) al.textContent = (areaSel && areaSel.value) || "كل المناطق";
    renderChips();
    if (!list.length) {
      if (psOpen) say("");
      else if (items.length) {
        var box = el("div", "stores-empty");
        box.innerHTML = '<svg class="stores-empty-art" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.3"/><path d="m16 16 4.5 4.5M8 10.8h5.6"/></svg>';
        box.append(el("strong", "", "مفيش متجر مطابق"), el("p", "", "جرّب كلمة تانية أو قسم مختلف، أو امسح الفلاتر واعرض كل المتاجر."));
        var clear = el("button", "stores-empty-btn", "امسح الفلاتر"); clear.type = "button";
        clear.addEventListener("click", function () { search.value = ""; catSel.value = ""; if (areaSel) areaSel.value = ""; render(); });
        box.append(clear); grid.append(box); say("");
      } else if (done && !failed) {
        // صفحة فاضية من غير كلمة بتبان كأنها بايظة. الكلمة دي بتقول إنها فاضية بالقصد، ومفيش
        // أي متجر وهمي بيتحط مكان اللي مش موجود.
        var none = el("div", "stores-empty");
        none.append(el("strong", "", "لا توجد متاجر منشورة بعد"), el("p", "", "أول ما المتاجر تتنشر هتظهر هنا مع منتجاتها."));
        grid.append(none); say("");
      } else say("");
    } else say("");
    more.hidden = done;
    renderPSearch();
  }
  // A shop the admin suspended or banned cannot take an order, so it is not listed beside working shops:
  // a card there reads as "open for business". The store page itself still shows the admin state, so a
  // direct link gets the honest answer, and the admin app stays the only place the state is changed.
  // The status field is written by the admin app only, never by the till and never by a restore. Absent or empty
  // means the admin never touched the shop, which is an open shop - that is the rule, not a side effect. A value we
  // do not recognize also counts as open: hiding a shop is an admin act and has to be said, so a typo or a status
  // from some other part of the system ("pending", "disabled") cannot quietly remove a working shop from here.
  var ADMIN_STATUS = { active: "open", suspended: "blocked", banned: "blocked" };
  function adminStatus(entry) {
    if (!entry || typeof entry !== "object") return "open";
    var raw = String(entry.status == null ? "" : entry.status).trim().toLowerCase();
    return raw ? (ADMIN_STATUS[raw] || "open") : "open";
  }
  function adminBlocked(entry) { return adminStatus(entry) === "blocked"; }
  // A store is whatever exists in Firebase, so the directory entry is only decoration: a name and a logo
  // if someone wrote them, otherwise the store's own settings. No entry means the store still appears.
  function enrich(k, v) {
    v = v || {};
    var root = "storefrontPublic/" + encodeURIComponent(k);
    return Promise.all([safe(root + "/categories.json"), safe(root + "/products.json?shallow=true"), safe(root + "/settings.json")]).then(function (r) {
      var st = r[2] && typeof r[2] === "object" ? r[2] : {};
      var name = str(v.name, 80) || str(st.storeName, 80);
      var logo = typeof v.logo === "string" && (imgOk.test(v.logo) || isMediaPath(v.logo)) ? v.logo : (isMediaPath(st.logoBase64) ? st.logoBase64 : "");
      var count = null;
      if (r[1] && typeof r[1] === "object") count = Object.keys(r[1]).length; else if (r[1] === null) count = 0;
      if (!name && !count) return null;                 // an empty node is not a shop
      var o = { key: k, name: (name || "متجر").slice(0, 80), logo: logo, updated: str(v.updatedAtUtc, 40), closed: v.closed === true, cats: [], count: count, address: str(st.address, 200), phone: str(st.phoneNumber, 20), area: "" };
      o.area = areaOf(o.address);
      if (r[0] && typeof r[0] === "object") { var seen = {}; Object.keys(r[0]).forEach(function (ck) { var n = r[0][ck] && str(r[0][ck].name, 40); if (n && !seen[n] && !isTestCat(n)) { seen[n] = 1; o.cats.push(n); } }); }
      return o;
    });
  }
  function load() {
    if (loading || done || !base()) return; loading = true; more.disabled = true; failed = false; if (!items.length) skeletons();
    // A shop appears here only because its owner opened a storefront on purpose: the directory entry is the
    // owner's own act, not a side effect of having a cashier. No entry means not listed, and an entry marked
    // hidden means the owner closed the shop window and disappears with its products.
    get("storefrontDirectory.json").catch(function (e) { if (e && (e.code === 401 || e.code === 403)) throw e; return null; }).then(function (data) {
      var dir = data && typeof data === "object" ? data : {};
      var keys = Object.keys(dir).filter(function (k) { return safeId.test(k) && dir[k] && dir[k].hidden !== true && !adminBlocked(dir[k]); }).sort();
      if (lastKey) keys = keys.filter(function (k) { return k > lastKey; });
      var page = keys.slice(0, PAGE);
      if (page.length < PAGE) done = true;
      var jobs = [];
      page.forEach(function (k) { lastKey = k; jobs.push(enrich(k, dir[k])); });
      return Promise.all(jobs).then(function (rows) { rows.forEach(function (r) { if (r) items.push(r); }); fillCats(); fillAreas(); render(); });
    }).catch(function (e) {
      failed = true; grid.textContent = "";
      if (e && (e.code === 401 || e.code === 403)) { done = true; more.hidden = true; say("قائمة المتاجر ستظهر هنا قريبًا."); }
      else { done = false; more.hidden = false; say("تعذر تحميل قائمة المتاجر الآن. اضغط «عرض المزيد» للمحاولة مرة أخرى."); if (items.length) render(); }
    }).then(function () { loading = false; more.disabled = false; });
  }
  function syncAppMode() {
    var on = location.hash === "#stores" && !document.body.classList.contains("store-mode");
    document.body.classList.toggle("app-mode", on);
  }
  window.addEventListener("hashchange", syncAppMode);
  syncAppMode();
  function start() { if (!started) { started = true; load(); loadMedia().then(function () { if (items.length) render(); }); } }
  search.addEventListener("input", render); catSel.addEventListener("change", render); sortSel.addEventListener("change", render);
  if (areaSel) areaSel.addEventListener("change", render);
  reset.addEventListener("click", function () { search.value = ""; catSel.value = ""; if (areaSel) areaSel.value = ""; render(); });
  more.addEventListener("click", load);
  renderRecentStores();
  if ("IntersectionObserver" in window) { new IntersectionObserver(function (e, o) { if (e[0].isIntersecting) { start(); o.disconnect(); } }, { rootMargin: "300px" }).observe(grid); } else start();
  document.querySelectorAll('a[href="#stores"]').forEach(function (a) { a.addEventListener("click", start); });
})();

/* v5.35: app-style transition between the directory and a store page.
   Tapping a card shows the store's own logo and name straight away instead of a white
   reload flash, and coming back restores the filters and scroll position you left. */
(function () {
  "use strict";
  var KEY = "se:dir-state";
  function read() { try { return JSON.parse(sessionStorage.getItem(KEY) || "null"); } catch (e) { return null; } }
  function save(o) { try { sessionStorage.setItem(KEY, JSON.stringify(o)); } catch (e) {} }
  function val(id) { var n = document.getElementById(id); return n ? n.value : ""; }
  var isStorePage = /[?&]store=/.test(location.search);
  var grid = document.getElementById("stores-grid");

  if (grid && !isStorePage) {
    var overlay = null;
    function build() {
      overlay = document.createElement("div");
      overlay.id = "se-open"; overlay.setAttribute("aria-hidden", "true");
      var box = document.createElement("div"); box.className = "seo-in";
      var logo = document.createElement("span"); logo.className = "seo-logo";
      var name = document.createElement("span"); name.className = "seo-name";
      var spin = document.createElement("span"); spin.className = "seo-spin";
      var hint = document.createElement("span"); hint.className = "seo-hint"; hint.textContent = "بيفتح المتجر…";
      box.append(logo, name, spin, hint); overlay.append(box); document.body.append(overlay);
      overlay._logo = logo; overlay._name = name;
      return overlay;
    }
    function open(cardEl) {
      if (!overlay) build();
      var nm = cardEl.querySelector(".store-meta > strong");
      overlay._name.textContent = nm ? nm.textContent : "المتجر";
      overlay._logo.textContent = "";
      var img = cardEl.querySelector(".store-logo img");
      if (img) { var c = document.createElement("img"); c.src = img.src; c.alt = ""; overlay._logo.append(c); }
      else { var lg = cardEl.querySelector(".store-logo"); overlay._logo.textContent = lg ? (lg.textContent || "•") : "•"; }
      requestAnimationFrame(function () { overlay.classList.add("on"); });
    }
    grid.addEventListener("click", function (ev) {
      var a = ev.target && ev.target.closest ? ev.target.closest("a.store-card") : null;
      if (!a) return;
      if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button) return;
      save({ y: Math.round(window.scrollY || 0), q: val("stores-search"), cat: val("stores-cat"), sort: val("stores-sort"), area: val("stores-area"), t: Date.now() });
      open(a);
    }, true);
    // coming back from a store can restore this page from the back/forward cache with the
    // opening screen still showing, so clear it on every restore.
    window.addEventListener("pageshow", function () {
      var o = document.getElementById("se-open"); if (o) o.classList.remove("on");
    });
    window.addEventListener("pagehide", function () {
      var o = document.getElementById("se-open"); if (o) o.classList.remove("on");
    });
  }

  // The sticky app bar parks under the site header instead of sliding beneath it, and the
  // section gets the header's real height as top padding so nothing starts underneath it.
  function measureHeader() {
    var h = document.querySelector(".site-header");
    if (!h) return;
    var px = Math.round(h.getBoundingClientRect().height);
    if (px > 0) document.documentElement.style.setProperty("--se-hdr", px + "px");
  }
  measureHeader();
  window.addEventListener("resize", measureHeader);
  window.addEventListener("load", measureHeader);
  window.addEventListener("orientationchange", measureHeader);

  if (isStorePage) {
    var back = document.querySelector(".sp-back");
    if (back) back.addEventListener("click", function (ev) {
      if (!document.referrer || document.referrer.indexOf(location.origin) !== 0 || /[?&]store=/.test(document.referrer)) return;
      ev.preventDefault(); history.back();
    });
    window.addEventListener("pageshow", function () {
      var o = document.getElementById("se-open"); if (o) o.classList.remove("on");
    });
    return;
  }

  var st = read();
  if (grid && st && Date.now() - (st.t || 0) < 300000) {
    window.addEventListener("load", function () {
      var s = document.getElementById("stores-search"), c = document.getElementById("stores-cat");
      var so = document.getElementById("stores-sort"), ar = document.getElementById("stores-area");
      var changed = false;
      if (s && !s.value && st.q) { s.value = st.q; changed = true; }
      if (c && !c.value && st.cat) { c.value = st.cat; changed = true; }
      if (so && !so.value && st.sort) { so.value = st.sort; changed = true; }
      if (ar && !ar.value && st.area) { ar.value = st.area; changed = true; }
      if (changed) { if (s) s.dispatchEvent(new Event("input")); if (c) c.dispatchEvent(new Event("change")); }
      if (st.y) setTimeout(function () { window.scrollTo(0, st.y); }, 350);
    });
  }
})();
