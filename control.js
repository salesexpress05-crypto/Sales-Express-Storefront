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
  return { kind: $("kind").value, value: $("value").value, startsAt: $("starts").value, endsAt: $("ends").value, text: $("text").value.trim().slice(0, 140) };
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
    row.querySelector(".when").textContent = live ? `شغال، فاضل ${left} يوم` : "منتهي";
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
for (const id of ["target", "product", "category", "kind", "value", "starts", "ends", "text"]) {
  $(id).addEventListener("input", () => { syncTargets(); renderPreview(); });
}
syncTargets();
$("load").addEventListener("click", loadStore);
$("store-key").addEventListener("keydown", (event) => { if (event.key === "Enter") loadStore(); });
const fromUrl = new URLSearchParams(location.search).get("store") || "";
if (fromUrl) { $("store-key").value = fromUrl; loadStore(); }
