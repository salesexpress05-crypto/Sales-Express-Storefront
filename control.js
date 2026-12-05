/* لوحة العروض: تقرأ بيانات المتجر وتعرض العرض كما سيراه الزبون، وتتحقق من المدخلات بنفس قواعد الموقع.
   الحفظ مقفول عمداً: العروض تُكتب من السيرفر، والموقع لا يرسل سعراً ولا يكتب عرضاً. */
const dbBase = (window.firebaseDatabaseUrl || "").replace(/\/$/, "");
const $ = (id) => document.getElementById(id);
const money = (value) => `${Number(value || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م`;
const safeKey = /^s_[0-9a-f]{32}$/;
const state = { store: "", products: [], categories: [], offers: {}, visibility: {} };

async function readNode(path) {
  const response = await fetch(`${dbBase}/${path}.json`, { headers: { Accept: "application/json", "X-Firebase-ETag": "true" } });
  if (response.status === 404 || response.status === 204) return null;
  if (!response.ok) throw new Error(`رفض Firebase القراءة (${response.status})`);
  return response.json();
}
const asMap = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});

/* نفس قواعد الموقع بالحرف: القيمة رقمية، النسبة مقصوصة عند ٩٠، والنهاية مطلوبة، والنتيجة لازم تكون
   فوق الصفر وأقل من سعر الرف، وإلا العرض مش عرض. */
function evaluateOffer(base, draft) {
  if (!(base > 0)) return { ok: false, why: "المنتج مالوش سعر في المتجر، فمش ممكن يتحط له عرض." };
  if (!draft.endsAt) return { ok: false, why: "لازم تحدد وقت نهاية العرض." };
  const end = Date.parse(draft.endsAt);
  if (!Number.isFinite(end)) return { ok: false, why: "وقت النهاية مش تاريخ مفهوم." };
  if (end <= Date.now()) return { ok: false, why: "وقت النهاية عدّى. العرض ده مش هيتطبق." };
  if (draft.startsAt) {
    const start = Date.parse(draft.startsAt);
    if (Number.isFinite(start) && start >= end) return { ok: false, why: "البداية بعد النهاية." };
  }
  const value = Number(draft.value);
  if (!Number.isFinite(value) || value <= 0) return { ok: false, why: "اكتب رقم أكبر من صفر." };
  const raw = draft.kind === "percent" ? base * (1 - Math.min(90, value) / 100) : value;
  const price = Math.round(raw * 100) / 100;
  if (price <= 0) return { ok: false, why: "السعر بعد العرض صفر، والموقع مش هيعرضه." };
  if (price >= base) return { ok: false, why: `العرض لازم يكون أقل من ${money(base)}، وهو دلوقتي ${money(price)}.` };
  return { ok: true, price, base };
}

function chosenProduct() {
  const key = $("product").value;
  return state.products.find((p) => p.key === key) || null;
}
function draft() {
  return { kind: $("kind").value, value: $("value").value, startsAt: readDateGroup("starts"), endsAt: readDateGroup("ends"), text: $("text").value.trim().slice(0, 140) };
}
function basePriceFor(product) {
  if (!product) return 0;
  return Number(product.discountPrice) > 0 ? Number(product.discountPrice) : Number(product.price || 0);
}

function renderPreview() {
  const target = $("target").value;
  let base = 0, name = "المتجر كله", category = "كل الأقسام";
  if (target === "product") {
    const product = chosenProduct();
    base = basePriceFor(product);
    name = product ? (product.name || "منتج بلا اسم") : "اختار منتج";
    category = product ? (product.categoryName || "") : "";
  } else if (target === "category") {
    const key = $("category").value;
    const categoryRow = state.categories.find((c) => c.key === key);
    name = categoryRow ? categoryRow.name : "قسم";
    category = "قسم كامل";
    base = categoryRow ? categoryRow.basePrice || 0 : 0;
  } else {
    const prices = state.products.map(basePriceFor).filter((n) => n > 0);
    base = prices.length ? Math.min(...prices) : 0;
    category = "المتجر كله";
  }
  const verdict = base > 0 ? evaluateOffer(base, draft()) : { ok: false, why: "مفيش سعر في المتجر لحساب العرض." };
  const shown = verdict.ok ? verdict.price : base;
  $("pv-name").textContent = name;
  $("pv-cat").textContent = category;
  $("pv-price").textContent = money(shown);
  const old = $("pv-old");
  old.hidden = !(verdict.ok && base > shown);
  old.textContent = money(base);
  const text = $("pv-text");
  const words = draft().text;
  text.hidden = !(verdict.ok && words);
  text.textContent = words;
  const box = $("verdict");
  box.hidden = false;
  box.textContent = verdict.ok
    ? (target === "product" || target === "category" ? `تمام: السعر هيبقى ${money(verdict.price)} بدل ${money(base)}.` : `تمام: أرخص منتج في المتجر هيبقى ${money(verdict.price)} بدل ${money(base)}.`)
    : verdict.why || "";
  box.className = verdict.ok ? "verdict ok" : "verdict bad";
  const save = $("save");
  if (save) save.disabled = !verdict.ok; // the click explains why, instead of a dead button
}

function fillSelectors() {
  const products = $("product");
  products.replaceChildren();
  for (const product of state.products) {
    const option = document.createElement("option");
    option.value = product.key;
    option.textContent = `${product.name || "(بلا اسم)"} — ${money(basePriceFor(product))}`;
    products.append(option);
  }
  const categories = $("category");
  categories.replaceChildren();
  for (const category of state.categories) {
    const option = document.createElement("option");
    option.value = category.key;
    option.textContent = category.name || category.key;
    categories.append(option);
  }
}

function renderOfferList() {
  const host = $("offer-list");
  host.replaceChildren();
  const rows = [];
  const now = Date.now();
  for (const [key, offer] of Object.entries(state.offers)) {
    if (key === "_shop" || key === "_category") continue;
    rows.push({ where: `منتج ${key}`, offer });
  }
  if (state.offers._shop) rows.push({ where: "المتجر كله", offer: state.offers._shop });
  for (const [key, offer] of Object.entries(asMap(state.offers._category))) rows.push({ where: `قسم ${key}`, offer });
  if (!rows.length) {
    $("list-state").hidden = false;
    $("list-state").textContent = "مفيش عروض على المتجر ده دلوقتي.";
    return;
  }
  $("list-state").hidden = true;
  for (const { where, offer } of rows) {
    const row = document.createElement("div");
    row.className = "list-row";
    const end = Date.parse(offer && offer.endsAt);
    const live = Number.isFinite(end) && end > now;
    const left = live ? Math.ceil((end - now) / 86400000) : 0;
    row.innerHTML = `<span class="where"></span><span class="what"></span><span class="when ${live ? "live" : "dead"}"></span>`;
    row.querySelector(".where").textContent = where;
    row.querySelector(".what").textContent = offer && offer.kind === "percent" ? `خصم ${Number(offer.value) || 0}%` : `${money(offer && offer.value)}`;
    row.querySelector(".when").textContent = live ? `شغال لحد ${arDate(end)}` : "منتهي";
    host.append(row);
  }
}

async function loadStore() {
  const key = $("store-key").value.trim();
  if (!safeKey.test(key)) { $("load-state").textContent = "مفتاح المتجر لازم يبدأ بـ s_ وبعده ٣٢ حرف صغير."; return; }
  $("load-state").textContent = "جارٍ التحميل…";
  try {
    const [directory, settings, products, categories, offers, visibility] = await Promise.all([
      readNode(`storefrontDirectory/${key}`).catch(() => null),
      readNode(`storefrontPublic/${key}/settings`).catch(() => null),
      readNode(`storefrontPublic/${key}/products`).catch(() => null),
      readNode(`storefrontPublic/${key}/categories`).catch(() => null),
      readNode(`storefrontPublic/${key}/offers`).catch(() => null),
      readNode(`storefrontPublic/${key}/siteVisibility`).catch(() => null)
    ]);
    state.store = key;
    state.products = Object.entries(asMap(products)).map(([k, v]) => ({ key: k, ...(v && typeof v === "object" ? v : {}) }));
    state.categories = Object.entries(asMap(categories)).map(([k, v]) => ({ key: k, ...(v && typeof v === "object" ? v : {}) }));
    state.offers = asMap(offers);
    state.visibility = asMap(visibility);
    // A store's own settings can be empty while the directory still knows its name, and a merchant has to
    // see his shop's name here rather than a key.
    const fromSettings = settings && typeof settings.storeName === "string" ? settings.storeName.trim() : "";
    const fromDirectory = directory && typeof directory.name === "string" ? directory.name.trim() : "";
    const name = fromSettings || fromDirectory;
    $("store-label").textContent = name || key;
    $("load-state").textContent = `${state.products.length.toLocaleString("en-US")} منتج، ${state.categories.length.toLocaleString("en-US")} قسم. العروض: ${Object.keys(state.offers).length ? Object.keys(state.offers).length.toLocaleString("en-US") : "مفيش"}.`;
    fillSelectors();
    renderOfferList();
    renderPreview();
  } catch (error) {
    $("load-state").textContent = error.message || "تعذر تحميل المتجر.";
  }
}

function syncTargets() {
  $("product-wrap").hidden = $("target").value !== "product";
  $("category-wrap").hidden = $("target").value !== "category";
}
/* ---------- الدخول والحفظ ----------
   التاجر بيدخل بنفس البريد وكلمة المرور اللي بيدخل بيهم على الكاشير، من نفس مشروع Firebase،
   فالكتابة بتتم بنفس الهوية اللي القواعد بتعرفها. مفيش مفتاح متجر في الصفحة ومفيش حساب تاني. */
const apiKey = window.firebaseApiKey || "";
// The identity endpoint is a setting so the flow can be exercised without a real password.
const authBase = window.firebaseAuthBase || "https://identitytoolkit.googleapis.com/v1";
const auth = { token: "", email: "", uid: "", expiresAt: 0 };

function authMessage(code) {
  const map = {
    EMAIL_NOT_FOUND: "مفيش حساب بالبريد ده.",
    INVALID_PASSWORD: "كلمة المرور غلط.",
    INVALID_LOGIN_CREDENTIALS: "البريد أو كلمة المرور غلط.",
    INVALID_EMAIL: "البريد مكتوب غلط.",
    USER_DISABLED: "الحساب ده موقوف.",
    TOO_MANY_ATTEMPTS_TRY_LATER: "محاولات كتير. جرّب بعد شوية.",
    MISSING_PASSWORD: "اكتب كلمة المرور.",
    API_KEY_INVALID: "إعداد المشروع ناقص (المفتاح العام)."
  };
  return map[code] || (code ? `تعذر الدخول (${code}).` : "تعذر الدخول.");
}

async function signIn() {
  const email = $("auth-email").value.trim(), password = $("auth-password").value;
  const box = $("auth-state");
  if (!apiKey) { box.textContent = "المفتاح العام للمشروع مش محمّل، فالدخول مش ممكن."; return; }
  if (!email || !password) { box.textContent = "اكتب البريد وكلمة المرور."; return; }
  box.textContent = "بنسجّل الدخول…";
  try {
    const response = await fetch(`${authBase}/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(authMessage(data && data.error && data.error.message));
    auth.token = String(data.idToken || ""); auth.email = String(data.email || email); auth.uid = String(data.localId || "");
    auth.expiresAt = Date.now() + (Number(data.expiresIn) || 3600) * 1000;
    $("auth-password").value = "";
    box.textContent = `داخل باسم ${auth.email}. الحفظ متاح.`;
    box.className = "verdict ok";
    renderPreview();
  } catch (error) {
    box.textContent = error instanceof TypeError ? "مش قادر أوصل للسيرفر. اتأكد من النت وجرّب تاني." : (error.message || "تعذر الدخول.");
    box.className = "verdict bad";
  }
}
function signedIn() { return !!auth.token && Date.now() < auth.expiresAt - 60000; }

const MONTHS = ["يناير","فبراير","مارس","أبريل","مايو","يونيو","يوليو","أغسطس","سبتمبر","أكتوبر","نوفمبر","ديسمبر"];
const pad2 = (n) => String(n).padStart(2, "0");
function fillDateGroup(prefix, allowEmpty) {
  const day = $(prefix + "-d"), mon = $(prefix + "-m"), year = $(prefix + "-y"), hour = $(prefix + "-h"), minute = $(prefix + "-min");
  const empty = allowEmpty ? '<option value="">—</option>' : "";
  const y0 = new Date().getFullYear();
  day.innerHTML = empty + Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join("");
  mon.innerHTML = empty + MONTHS.map((name, i) => `<option value="${i + 1}">${name}</option>`).join("");
  year.innerHTML = empty + [y0, y0 + 1].map((v) => `<option value="${v}">${v}</option>`).join("");
  hour.innerHTML = empty + Array.from({ length: 24 }, (_, i) => `<option value="${i}">${pad2(i)}</option>`).join("");
  minute.innerHTML = empty + Array.from({ length: 12 }, (_, i) => `<option value="${i * 5}">${pad2(i * 5)}</option>`).join("");
}
function setDateGroup(prefix, date) {
  const d = date instanceof Date && Number.isFinite(date.getTime()) ? date : null;
  $(prefix + "-d").value = d ? String(d.getDate()) : "";
  $(prefix + "-m").value = d ? String(d.getMonth() + 1) : "";
  $(prefix + "-y").value = d ? String(d.getFullYear()) : "";
  $(prefix + "-h").value = d ? String(d.getHours()) : "";
  $(prefix + "-min").value = d ? String(d.getMinutes() - (d.getMinutes() % 5)) : "";
}
/** The group as an ISO string, or "" when nothing is picked. Empty pieces fall back to a sane default. */
function readDateGroup(prefix) {
  const day = $(prefix + "-d").value, mon = $(prefix + "-m").value, year = $(prefix + "-y").value;
  if (!day || !mon || !year) return "";
  const hour = $(prefix + "-h").value || "0", minute = $(prefix + "-min").value || "0";
  const d = new Date(Number(year), Number(mon) - 1, Number(day), Number(hour), Number(minute), 0, 0);
  return Number.isFinite(d.getTime()) ? d.toISOString() : "";
}
/** Arabic date for a timestamp: 8 ديسمبر، 23:00 */
function arDate(ts) {
  const d = new Date(ts);
  if (!Number.isFinite(d.getTime())) return "";
  return `${d.getDate()} ${MONTHS[d.getMonth()]}، ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
function toIso(local) { if (!local) return ""; const d = new Date(local); return Number.isFinite(d.getTime()) ? d.toISOString() : ""; }

async function saveOffer() {
  if (!signedIn()) {
    const ended = !!auth.email;
    auth.token = "";
    $("save-note").textContent = ended ? "انتهت الجلسة. سجّل الدخول تاني - اللي كتبته لسه مكانه." : "سجّل الدخول الأول.";
    $("save-note").className = "verdict bad";
    if (ended) { const box = $("auth-state"); if (box) { box.textContent = "الجلسة انتهت. سجّل الدخول من تاني للحفظ."; box.className = "verdict bad"; } }
    return;
  }
  const target = $("target").value;
  const product = chosenProduct();
  const base = target === "product" ? basePriceFor(product) : target === "category"
    ? (state.categories.find((c) => c.key === $("category").value) || {}).basePrice || 0
    : Math.min.apply(null, state.products.map(basePriceFor).filter((n) => n > 0));
  const verdict = evaluateOffer(base, draft());
  if (!verdict.ok) { $("verdict").className = "verdict bad"; $("verdict").textContent = verdict.why; return; }
  const d = draft();
  const offer = { kind: d.kind, value: Number(d.value), endsAt: toIso(d.endsAt), text: d.text, updatedAtUtc: new Date().toISOString(), updatedBy: auth.email };
  if (d.startsAt) offer.startsAt = toIso(d.startsAt);
  const path = target === "product" ? `offers/${product.key}` : target === "category" ? `offers/_category/${$("category").value}` : "offers/_shop";
  $("save").disabled = true; $("save-note").textContent = "بنحفظ…";
  try {
    const response = await fetch(`${dbBase}/storefrontPublic/${state.store}/${path}.json?auth=${encodeURIComponent(auth.token)}`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(offer)
    });
    if (response.status === 401) {
      auth.token = "";
      const box = $("auth-state"); if (box) { box.textContent = "الجلسة انتهت. سجّل الدخول من تاني للحفظ."; box.className = "verdict bad"; }
      throw new Error("انتهت الجلسة. سجّل الدخول تاني - اللي كتبته لسه مكانه.");
    }
    if (response.status === 403) throw new Error("الحساب ده مش مسموح له يكتب على المتجر ده. العرض ما اتحفظش.");
    if (!response.ok) throw new Error(`Firebase رفض الحفظ (${response.status}).`);
    await loadStore();
    $("save-note").textContent = "اتحفظ. الزبون هيشوف العرض الجديد على طول.";
    $("save-note").className = "verdict ok";
  } catch (error) {
    const offline = error instanceof TypeError;
    $("save-note").textContent = offline
      ? "مش قادر أوصل للسيرفر. اتأكد من النت وجرّب تاني - اللي كتبته لسه مكانه."
      : (error.message || "تعذر الحفظ.");
    $("save-note").className = "verdict bad";
  } finally { $("save").disabled = !verdict.ok; }
}

for (const id of ["target", "product", "category", "kind", "value", "starts-d", "starts-m", "starts-y", "starts-h", "starts-min", "ends-d", "ends-m", "ends-y", "ends-h", "ends-min", "text"]) {
  $(id).addEventListener("input", () => { fillDateGroup("starts", true);
fillDateGroup("ends", false);
{ const d = new Date(); d.setDate(d.getDate() + 3); d.setHours(23, 0, 0, 0); setDateGroup("ends", d); }
syncTargets(); renderPreview(); });
}
syncTargets();
$("load").addEventListener("click", loadStore);
$("auth-signin").addEventListener("click", signIn);
$("save").addEventListener("click", saveOffer);
// An edit can outlast the token. Say it out loud instead of leaving a dead button, and never clear what was typed.
setInterval(function () {
  if (!auth.token) return;
  if (signedIn()) return;
  auth.token = "";
  const note = $("save-note");
  if (note) { note.textContent = "انتهت الجلسة. سجّل الدخول تاني - اللي كتبته لسه مكانه."; note.className = "verdict bad"; }
  const box = $("auth-state");
  if (box) { box.textContent = "الجلسة انتهت. سجّل الدخول من تاني للحفظ."; box.className = "verdict bad"; }
  renderPreview();
}, 30000);
if (!apiKey) { $("auth-state").textContent = "المفتاح العام للمشروع مش محمّل في الصفحة، فالدخول مش ممكن."; }
$("store-key").addEventListener("keydown", (event) => { if (event.key === "Enter") loadStore(); });
const fromUrl = new URLSearchParams(location.search).get("store") || "";
if (fromUrl) { $("store-key").value = fromUrl; loadStore(); }
