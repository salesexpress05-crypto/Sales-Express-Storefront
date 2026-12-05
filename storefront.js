const $ = (id) => document.getElementById(id);
const SOCIAL_ICONS = {
  instagram: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"></rect><circle cx="12" cy="12" r="4"></circle><path d="M17.5 6.5h.01"></path></svg>',
  facebook: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.5 4.5h-2A3.5 3.5 0 0 0 10 8v2.5H7.5v3H10V21h3v-7.5h2.4l.6-3H13V8a.5.5 0 0 1 .5-.5h2z"></path></svg>',
  whatsapp: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11.6a8 8 0 0 1-11.8 7L4 20l1.4-4A8 8 0 1 1 20 11.6Z"></path><path d="M9 8.5c.6 2.6 2 4 4.5 4.8l1-1.2 2 .9c-.2 1.3-1.3 2.1-2.5 2-3.8-.4-6.6-3.1-7.2-6.8-.2-1.2.7-2.4 2-2.5l.8 2z"></path></svg>',
  x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 4 16 16M20 4 4 20M4 4h5l11 16h-5z"></path></svg>'
};
const SOCIAL_PLATFORMS = [["instagram", "انستجرام"], ["facebook", "فيسبوك"], ["whatsapp", "واتساب"], ["x", "إكس"]];
function safeSocialUrl(value) { try { const url = new URL(String(value || "").trim()); return url.protocol === "https:" ? url.href : ""; } catch { return ""; } }

const firebaseDatabaseUrl = window.firebaseDatabaseUrl;
function sanitizeStoreKey(value) { const key = String(value == null ? "" : value).trim(); return /^[A-Za-z0-9_-]{1,64}$/.test(key) ? key : ""; }
let storeId = sanitizeStoreKey(new URLSearchParams(location.search).get("store"));
// Kept aside before the store URL is pinned: the ?p=<product> link must survive the cleanup.
let pendingProductKey = new URLSearchParams(location.search).get("p") || "";
// New storefront addresses are opaque random keys. The second form only preserves
// pre-migration merchant links until their owner opens Storefront Settings once.
const safeId = /^(?:s_[a-f0-9]{32}|[A-Za-z0-9_-]{20,128})$/;
const state = { settings: {}, categories: [], products: [], totalCount: 0, closed: { active: false, reason: "", since: "" }, cart: new Map(), activeCategory: "all", busy: false, framePayload: null, returnPhotos: [], openProduct: null, quotedTotal: null };
let framePayloadRetry = 0;
let initialLoadingFinished = false;
const ordersStorageKey = () => `sales-express-orders:${storeId}`;
function finishInitialLoading() {
  if (initialLoadingFinished) return;
  initialLoadingFinished = true;
  const loader = $("loading");
  if (!loader) return;
  loader.classList.add("done");
  window.setTimeout(() => { loader.hidden = true; loader.setAttribute("aria-hidden", "true"); }, 180);
}
// A failed remote request must never leave the storefront behind a permanent spinner.
window.setTimeout(finishInitialLoading, 5000);
function readOrderHistory() { try { const data = JSON.parse(localStorage.getItem(ordersStorageKey()) || "[]"); return Array.isArray(data) ? data : []; } catch { return []; } }
// The cart survives a reload, a phone call or a WhatsApp detour: customers keep what they picked.
const cartStorageKey = () => `sales-express-cart:${storeId}`;
function readCart() { try { const data = JSON.parse(localStorage.getItem(cartStorageKey()) || "{}"); return data && typeof data === "object" && !Array.isArray(data) ? data : {}; } catch { return {}; } }
function saveCart() { try { const plain = {}; if (state.partial) { const kept = readCart(); for (const code of Object.keys(kept)) { if (!state.products.some((p) => p.code === code)) plain[code] = kept[code]; } } for (const [code, entry] of state.cart) { const quantity = Math.max(0, Math.min(99, Number(entry.quantity) || 0)); if (quantity > 0) plain[code] = quantity; } if (Object.keys(plain).length) localStorage.setItem(cartStorageKey(), JSON.stringify(plain)); else localStorage.removeItem(cartStorageKey()); } catch {} }
function restoreCart() {
  const saved = readCart();
  for (const [code, quantity] of Object.entries(saved)) {
    const product = state.products.find((item) => item.code === code);
    const count = Math.max(0, Math.min(99, Number(quantity) || 0));
    if (product && count > 0) state.cart.set(code, { product, quantity: count });
  }
}
function saveOrderHistory(items) { try { localStorage.setItem(ordersStorageKey(), JSON.stringify(items.slice(0, 30))); } catch {} }

function dbUrl(path) { return `${firebaseDatabaseUrl.replace(/\/$/, "")}/${path}.json`; }
/* Reads go through the browser cache with Firebase's ETag. The store catalogue is
   megabytes of inline images, so a shopper who comes back should not pull it again;
   Firebase still revalidates on every load, so an edited price shows at once and an
   unchanged catalogue costs a 304 with no body. */
async function read(path) {
  const response = await fetch(dbUrl(path), { headers: { "Accept": "application/json", "X-Firebase-ETag": "true" }, cache: "default" });
  if (!response.ok) throw new Error(`Firebase رفض قراءة بيانات المتجر (${response.status}).`);
  return response.json();
}
// First paint: the first 48 products by key (about 20 KB) instead of the whole catalogue (about 420 KB for 1,001 products).
async function readProductsFirstPage(path, size) {
  const url = `${dbUrl(path)}?orderBy=%22%24key%22&limitToFirst=${size}`;
  const response = await fetch(url, { headers: { "Accept": "application/json" }, cache: "default" });
  if (!response.ok) throw new Error(`Firebase رفض قراءة بيانات المتجر (${response.status}).`);
  return response.json();
}
/* The shop card shows the shop's real product count while the rest of the catalogue is still coming down.
   A key-only read is 26 KB for a thousand products; the full catalogue is 419 KB. */
/* Which optional nodes exist, in one small request. A shallow read returns the store node's keys only,
   so a store that has never had an offer costs one request and produces no 404s, instead of two misses on
   every load of every store. */
async function readNodeKeys(path) {
  const response = await fetch(`${dbUrl(path)}?shallow=true`, { headers: { "Accept": "application/json" }, cache: "default" });
  if (!response.ok) throw new Error(`Firebase رفض قراءة مفاتيح المتجر (${response.status}).`);
  return response.json();
}
async function readProductKeys(path) {
  const response = await fetch(`${dbUrl(path)}?shallow=true`, { headers: { "Accept": "application/json" }, cache: "default" });
  if (!response.ok) throw new Error(`Firebase رفض قراءة عدد المنتجات (${response.status}).`);
  return response.json();
}
/* الطلب بيروح لخدمة الطلبات، وهي اللي بتسعّره من كتالوج المحل. الصفحة مابتبعتش إجمالي ولا بتثق في
   إجمالي: الرقم اللي بيتعرض وبيتدفع هو اللي راجع في الرد. لو الخدمة مش منشورة، الصفحة بتقول كده
   بصراحة بدل ما تكتب طلب بسعر محسوب على جهاز الزبون. */
const ORDER_API = String(window.SE_ORDER_API_BASE || "").trim().replace(/\/+$/, "");
async function createOrder(payload) {
  if (!ORDER_API) throw new Error("الطلب أونلاين مش متاح دلوقتي. كلّم المتجر على رقمه وابعته على واتساب.");
  const response = await fetch(`${ORDER_API}/order`, {
    method: "POST", headers: { "Content-Type": "application/json", "Accept": "application/json" },
    body: JSON.stringify(payload), cache: "no-store"
  });
  const body = await response.json().catch(() => null);
  if (response.status === 409) {
    const error = new Error((body && body.message) || "تغيرت أسعار بعض الأصناف أو نفدت. حدّث السلة ثم أعد المحاولة.");
    error.catalogueChanged = true;
    error.problems = (body && body.problems) || [];
    throw error;
  }
  if (!response.ok || !body || !body.orderId) {
    throw new Error((body && (body.message || body.error)) || "المتجر رفض الطلب، فالطلب ماتسجلش. جرّب تاني.");
  }
  return body;
}
/* هل الدفع أونلاين مفعّل للمحل ده؟ بنسأل قبل الزرار مش بعده، عشان الزبون يعرف إنه هيدفع عند الاستلام
   وهو لسه بيقرا، مش بعد ما يبعت. */
async function paymentAvailability() {
  if (!ORDER_API) return null;
  try {
    const response = await fetch(`${ORDER_API}/health`, { cache: "no-store", headers: { Accept: "application/json" } });
    if (!response.ok) return null;
    const body = await response.json();
    return body && body.payment === "configured";
  } catch { return null; }
}
async function startPayment(order) {
  const result = await fetch(`${ORDER_API}/pay`, {
    method: "POST", headers: { "Content-Type": "application/json", "Accept": "application/json" },
    body: JSON.stringify({ storeId, orderId: order.orderId }), cache: "no-store"
  }).then(async (response) => ({ status: response.status, body: await response.json().catch(() => null) })).catch(() => ({ status: 0, body: null }));
  if (result.status === 200 && result.body && typeof result.body.checkoutUrl === "string" && /^https?:\/\//i.test(result.body.checkoutUrl)) {
    location.assign(result.body.checkoutUrl);
    return;
  }
  const message = $("checkout-message"); if (!message) return;
  const line = document.createElement("span"); line.className = "checkout-paynote";
  line.textContent = result.status === 503
    ? "الدفع أونلاين مش مفعّل للمتجر ده، فتدفع عند الاستلام."
    : "مقدرناش نبدأ الدفع دلوقتي. طلبك اتسجل زي ما هو، وتقدر تدفع عند الاستلام.";
  message.append(document.createElement("br"), line);
}
async function refreshOrderStatuses() {
  if (!safeId.test(storeId || "")) return;
  const history = readOrderHistory();
  if (history.length === 0) return;
  let changed = false;
  await Promise.all(history.map(async (order) => {
    // Keep the customer's private cancellation even if an older public status is cached.
    if (order.status === "Cancelled") return;
    try {
      const status = await read(`storefrontOrderStatus/${storeId}/${encodeURIComponent(order.id)}`);
      if (status && typeof status.status === "string" && order.status !== status.status) {
        order.status = status.status; order.updatedAtUtc = status.updatedAtUtc || order.updatedAtUtc; changed = true;
      }
      const cancelNote = status && (typeof status.cancelReason === "string" ? status.cancelReason : (typeof status.storeNote === "string" ? status.storeNote : null));
      if (cancelNote !== null && order.storeNote !== cancelNote) { order.storeNote = cancelNote; changed = true; }
    } catch { /* The receipt stays available locally when the customer is offline. */ }
  }));
  if (changed) saveOrderHistory(history);
  renderOrderHistory();
}
async function cancelOrder(order) {
  const response = await fetch(dbUrl(`storefrontOrders/${storeId}/${encodeURIComponent(order.id)}`), {
    method: "PATCH", headers: { "Content-Type": "application/json", "Accept": "application/json" },
    body: JSON.stringify({ status: "Cancelled", updatedAtUtc: new Date().toISOString(), cancelToken: order.cancelToken }), cache: "no-store"
  });
  if (!response.ok) throw new Error("تعذر إلغاء الطلب. قد يكون المتجر بدأ تجهيزه بالفعل.");
  order.status = "Cancelled"; order.updatedAtUtc = new Date().toISOString();
  const history = readOrderHistory(); saveOrderHistory(history); renderOrderHistory();
}
function reorderOrder(order) {
  const items = Array.isArray(order.items) ? order.items : [];
  let added = 0;
  for (const item of items) {
    const product = state.products.find((entry) => entry.code === item.code);
    if (!product) continue;
    const current = state.cart.get(product.code);
    const quantity = Math.min(99, (current ? current.quantity : 0) + Math.max(1, Number(item.quantity) || 1));
    state.cart.set(product.code, { product, quantity }); added += 1;
  }
  renderCart();
  if (added) { openCart(); toast(`تمت إضافة ${added.toLocaleString("en-US")} صنف من الطلب إلى السلة`); }
  else toast("المنتجات في الطلب ده مش متاحة حاليًا");
}
function renderOrderHistory() {
  const host = $("order-history-list"); host.replaceChildren();
  const orders = readOrderHistory(); $("customer-orders").hidden = orders.length === 0;
  for (const order of orders) {
    const card = document.createElement("article"); card.className = "history-card";
    const details = document.createElement("div"); details.className = "history-body";
    const head = document.createElement("div"); head.className = "history-head";
    const heading = document.createElement("strong"); heading.textContent = `طلب ${order.id.slice(-7)}`;
    const tone = order.status === "Cancelled" ? "cancelled" : order.status === "Delivered" ? "done" : order.status === "Confirmed" ? "confirmed" : "pending";
    const status = document.createElement("span"); status.className = `history-status ${tone}`;
    status.textContent = order.status === "Cancelled" ? "تم الإلغاء" : order.status === "Confirmed" ? "تم تأكيد طلبك" : order.status === "Delivered" ? "تم تنفيذ الطلب" : "قيد المراجعة";
    head.append(heading, status); details.append(head);
    const meta = document.createElement("p"); meta.className = "history-meta";
    meta.textContent = `${new Date(order.createdAtUtc).toLocaleString("ar-EG-u-nu-latn")} · ${order.itemCount} صنف · ${money(order.total)}`;
    details.append(meta);
    const items = Array.isArray(order.items) ? order.items : [];
    if (items.length) {
      const strip = document.createElement("div"); strip.className = "history-thumbs";
      items.slice(0, 4).forEach((item) => {
        const product = state.products.find((entry) => entry.code === item.code);
        const src = product ? imageSource(pickImage(product.images)) : "";
        if (src) { const img = document.createElement("img"); img.className = "history-thumb"; img.alt = item.name || ""; img.src = src; strip.append(img); }
        else { const ph = document.createElement("span"); ph.className = "history-thumb is-empty"; ph.setAttribute("aria-hidden", "true"); ph.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"></rect><circle cx="8.5" cy="9.5" r="1.6"></circle><path d="M4 17l5-5 4 4 3-2 4 4"></path></svg>'; strip.append(ph); }
      });
      if (items.length > 4) { const more = document.createElement("span"); more.className = "history-thumb is-more"; more.textContent = "+" + (items.length - 4).toLocaleString("en-US"); strip.append(more); }
      details.append(strip);
    }
    if (order.status === "Cancelled" && order.storeNote) { const note = document.createElement("p"); note.className = "history-note"; note.textContent = `سبب الإلغاء: ${order.storeNote}`; details.append(note); }
    card.append(details);
    const actions = document.createElement("div"); actions.className = "history-actions";
    const again = document.createElement("button"); again.className = "reorder-btn"; again.type = "button"; again.textContent = "أضف للسلة تاني";
    again.addEventListener("click", () => reorderOrder(order)); actions.append(again);
    if (order.status === "New") { const cancel = document.createElement("button"); cancel.className = "cancel-order"; cancel.type = "button"; cancel.textContent = "إلغاء الطلب"; cancel.addEventListener("click", async () => { cancel.disabled = true; try { await cancelOrder(order); } catch (error) { console.error("SE-LOAD-FAIL", error && (error.stack || error)); cancel.disabled = false; alert(error.message); } }); actions.append(cancel); }
    card.append(actions);
    host.append(card);
  }
  if (orders.length && !activeReturnPolicy()) {
    const foot = document.createElement("p"); foot.className = "history-footnote";
    foot.textContent = "الاسترجاع غير متاح لهذا المتجر حاليًا. لو محتاج ترجّع حاجة، تواصل مع المتجر مباشرة.";
    host.append(foot);
  }
}

// ===== Returns (storefrontReturns shared contract) =====
const returnsStorageKey = () => `sales-express-returns:${storeId}`;
function readReturnsHistory() { try { const data = JSON.parse(localStorage.getItem(returnsStorageKey()) || "[]"); return Array.isArray(data) ? data : []; } catch { return []; } }
function saveReturnsHistory(items) { try { localStorage.setItem(returnsStorageKey(), JSON.stringify(items.slice(0, 30))); } catch {} }
function activeReturnPolicy() {
  const p = state.settings && state.settings.returnPolicy;
  if (!p || p.enabled !== true) return null;
  const days = Number(p.days);
  return { days: Number.isFinite(days) ? Math.min(365, Math.max(1, Math.floor(days))) : 14, conditions: String(p.conditions || "").slice(0, 1000), allowPartial: p.allowPartial === true };
}
const MAX_RETURNS_PER_ORDER = 5;
function eligibleReturnOrders(policy) {
  const now = Date.now(); const windowMs = policy.days * 86400000;
  const filedCounts = {};
  for (const r of readReturnsHistory()) filedCounts[r.orderId] = (filedCounts[r.orderId] || 0) + 1;
  return readOrderHistory().filter((o) => o.status === "Delivered" && (filedCounts[o.id] || 0) < MAX_RETURNS_PER_ORDER && typeof o.phone === "string" && o.phone.length > 0 && Array.isArray(o.items) && o.items.length > 0 && Number.isFinite(new Date(o.createdAtUtc).getTime()) && (now - new Date(o.createdAtUtc).getTime()) <= windowMs);
}
const RETURN_STATUS_LABELS = { New: "قيد المراجعة", Approved: "تمت الموافقة على الإرجاع", Rejected: "تم رفض الإرجاع", Received: "تم استلام المرتجع", Refunded: "تم رد المبلغ" };
function renderReturnsHistory() {
  const host = $("returns-history-list"); if (!host) return;
  const returns = readReturnsHistory(); $("customer-returns").hidden = returns.length === 0;
  host.replaceChildren();
  for (const ret of returns) {
    const card = document.createElement("article"); card.className = "history-card";
    const details = document.createElement("div");
    const heading = document.createElement("strong"); heading.textContent = `إرجاع ${ret.code}`;
    const meta = document.createElement("p"); meta.textContent = `${new Date(ret.createdUtc).toLocaleString("ar-EG-u-nu-latn")} · طلب ${String(ret.orderId).slice(-7)}`;
    const status = document.createElement("span");
    const done = ret.status === "Approved" || ret.status === "Received" || ret.status === "Refunded";
    status.className = `history-status ${ret.status === "Rejected" ? "cancelled" : done ? "done" : "pending"}`;
    status.textContent = RETURN_STATUS_LABELS[ret.status] || "قيد المراجعة";
    details.append(heading, meta, status);
    if (ret.storeNote) { const note = document.createElement("p"); note.className = "history-note"; note.textContent = `ملاحظة المتجر: ${ret.storeNote}`; details.append(note); }
    card.append(details); host.append(card);
  }
}
async function refreshReturnStatuses() {
  if (!safeId.test(storeId || "")) return;
  const returns = readReturnsHistory(); if (returns.length === 0) return;
  let changed = false;
  await Promise.all(returns.map(async (ret) => {
    try {
      const status = await read(`storefrontReturnStatus/${storeId}/${encodeURIComponent(ret.id)}`);
      if (status && typeof status.status === "string" && ret.status !== status.status) { ret.status = status.status; changed = true; }
      if (status && typeof status.storeNote === "string" && ret.storeNote !== status.storeNote) { ret.storeNote = status.storeNote; changed = true; }
    } catch { /* keep the local copy when offline */ }
  }));
  if (changed) saveReturnsHistory(returns);
  renderReturnsHistory();
}
const MAX_RETURN_PHOTOS = 3;
function renderReturnPhotos() {
  const list = $("returns-photos-list"); list.replaceChildren();
  state.returnPhotos.forEach((photo, index) => {
    const item = document.createElement("div"); item.className = "returns-photo";
    const img = document.createElement("img"); img.src = "data:image/jpeg;base64," + photo; img.alt = `صورة المنتج ${index + 1}`;
    const remove = document.createElement("button"); remove.type = "button"; remove.className = "returns-photo-remove"; remove.setAttribute("aria-label", "إزالة الصورة"); remove.textContent = "×";
    remove.addEventListener("click", () => { state.returnPhotos.splice(index, 1); renderReturnPhotos(); });
    item.append(img, remove); list.append(item);
  });
  $("returns-photo-add").hidden = state.returnPhotos.length >= MAX_RETURN_PHOTOS;
}
function canvasToJpegBase64(source, width, height, maxSide, quality) {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", quality).split(",")[1] || "";
}
async function processReturnPhoto(file) {
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("تعذرت قراءة الصورة."));
    reader.readAsDataURL(file);
  });
  const image = await new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("الملف ليس صورة صالحة."));
    img.src = dataUrl;
  });
  const attempts = [[800, 0.6], [640, 0.5], [480, 0.45]];
  for (const [maxSide, quality] of attempts) {
    const base64 = canvasToJpegBase64(image, image.naturalWidth, image.naturalHeight, maxSide, quality);
    if (base64.length >= 100 && base64.length <= 150000) return base64;
  }
  throw new Error("تعذر ضغط إحدى الصور بالشكل المطلوب. جرّب صورة أوضح وأصغر.");
}
async function handleReturnPhotoFiles(files) {
  const message = $("returns-message");
  for (const file of Array.from(files || [])) {
    if (state.returnPhotos.length >= MAX_RETURN_PHOTOS) break;
    if (!file || !String(file.type || "").startsWith("image/")) continue;
    try {
      const base64 = await processReturnPhoto(file);
      state.returnPhotos.push(base64);
    } catch (error) {
      message.className = "form-message error"; text(message, error.message || "تعذر تجهيز الصورة.");
    }
  }
  $("returns-photos-input").value = "";
  renderReturnPhotos();
}
function openReturns() {
  const policy = activeReturnPolicy(); if (!policy) return;
  const message = $("returns-message"); message.className = "form-message"; text(message, "");
  const policyLine = $("returns-policy");
  policyLine.textContent = `سياسة الإرجاع: خلال ${policy.days} يوم من تاريخ الطلب.${policy.conditions ? " " + policy.conditions : ""}`;
  const select = $("returns-order");
  const orders = eligibleReturnOrders(policy);
  select.replaceChildren();
  for (const order of orders) {
    const option = document.createElement("option");
    option.value = order.id;
    option.textContent = `طلب ${order.id.slice(-7)} — ${new Date(order.createdAtUtc).toLocaleDateString("ar-EG-u-nu-latn")} — ${money(order.total)}`;
    select.appendChild(option);
  }
  $("returns-form").hidden = orders.length === 0;
  $("returns-empty").hidden = orders.length !== 0;
  state.returnPhotos = []; renderReturnPhotos();
  renderReturnItems(policy);
  const first = orders[0];
  if (first) { $("returns-phone").value = ""; $("returns-name").value = ""; }
  $("returns-overlay").hidden = false; $("returns-modal").classList.add("open"); $("returns-modal").setAttribute("aria-hidden", "false"); document.body.classList.add("lock-scroll");
}
function closeReturns() { $("returns-overlay").hidden = true; $("returns-modal").classList.remove("open"); $("returns-modal").setAttribute("aria-hidden", "true"); document.body.classList.remove("lock-scroll"); }
function selectedReturnOrder() { const id = $("returns-order").value; return readOrderHistory().find((o) => o.id === id) || null; }
function renderReturnItems(policy) {
  const host = $("returns-items"); host.replaceChildren();
  const order = selectedReturnOrder(); if (!order) return;
  if (!policy.allowPartial) {
    const note = document.createElement("p"); note.className = "modal-summary"; note.textContent = `سيُرجَّع الطلب كاملًا (${order.itemCount} صنف).`; host.append(note); return;
  }
  for (const item of order.items) {
    const row = document.createElement("label"); row.className = "returns-item";
    const check = document.createElement("input"); check.type = "checkbox"; check.dataset.code = item.code; check.checked = true;
    const name = document.createElement("span"); name.className = "returns-item-name"; name.textContent = item.name || item.code;
    const qty = document.createElement("input"); qty.type = "number"; qty.min = "1"; qty.max = String(item.quantity); qty.value = String(item.quantity); qty.className = "returns-item-qty"; qty.setAttribute("aria-label", "الكمية");
    row.append(check, name, qty); host.append(row);
  }
}
async function submitReturns(event) {
  event.preventDefault(); if (state.busy) return;
  const policy = activeReturnPolicy(); if (!policy) return;
  const button = $("returns-submit"); const message = $("returns-message");
  const order = selectedReturnOrder();
  const fail = (msg) => { message.className = "form-message error"; text(message, msg); };
  if (!order) return fail("اختر الطلب الذي تريد إرجاعه.");
  if ((Date.now() - new Date(order.createdAtUtc).getTime()) > policy.days * 86400000) return fail(`انتهت مدة الإرجاع (${policy.days} يوم) لهذا الطلب.`);
  const phone = String($("returns-phone").value || "").trim();
  if (!phone) return fail("اكتب رقم هاتفك.");
  if (phone !== String(order.phone || "").trim()) return fail("رقم الهاتف لا يطابق الرقم المسجل على هذا الطلب.");
  const customerName = String($("returns-name").value || "").trim();
  if (!customerName) return fail("اكتب اسمك.");
  const reason = String($("returns-reason").value || "").trim();
  if (!reason) return fail("اكتب سبب الإرجاع.");
  if (reason.length > 500) return fail("سبب الإرجاع طويل جدًا (500 حرف كحد أقصى).");
  if (state.returnPhotos.length < 1) return fail("أضف صورة واحدة على الأقل توضح حالة المنتج.");
  let items;
  if (policy.allowPartial) {
    items = [];
    $("returns-items").querySelectorAll("input[type=checkbox]").forEach((check) => {
      if (!check.checked) return;
      const ordered = order.items.find((i) => i.code === check.dataset.code);
      const qtyInput = check.parentElement.querySelector(".returns-item-qty");
      const quantity = Math.floor(Number(qtyInput.value));
      if (!ordered || !Number.isFinite(quantity)) return;
      if (quantity < 1 || quantity > ordered.quantity) { items = null; return; }
      items.push({ code: ordered.code, name: String(ordered.name || ordered.code).slice(0, 200), quantity });
    });
    if (items === null) return fail("الكمية المطلوب إرجاعها أكبر من الكمية المطلوبة.");
    if (items.length === 0) return fail("اختر صنفًا واحدًا على الأقل للإرجاع.");
  } else {
    items = order.items.map((i) => ({ code: i.code, name: String(i.name || i.code).slice(0, 200), quantity: i.quantity }));
  }
  const code = "R-" + Array.from(crypto.getRandomValues(new Uint8Array(4))).map((b) => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[b % 32]).join("").slice(0, 6);
  const nowUtc = new Date().toISOString();
  const photos = {}; state.returnPhotos.slice(0, MAX_RETURN_PHOTOS).forEach((photo, index) => { photos[String(index + 1)] = photo; });
  const payload = { code, orderId: order.id, orderPhone: phone, customerName: customerName.slice(0, 100), items, reason: reason.slice(0, 500), photos, status: "New", createdUtc: nowUtc, updatedUtc: nowUtc, storeNote: "" };
  state.busy = true; button.disabled = true; button.innerHTML = '<span class="spinner"></span> جارٍ إرسال طلب الإرجاع'; message.className = "form-message"; text(message, "");
  try {
    let savedKey = null;
    for (let slot = 1; slot <= MAX_RETURNS_PER_ORDER; slot++) {
      const retKey = `${order.id}_${slot}`;
      const response = await fetch(dbUrl(`storefrontReturns/${storeId}/${encodeURIComponent(retKey)}`), { method: "PUT", headers: { "Content-Type": "application/json", "Accept": "application/json" }, body: JSON.stringify(payload), cache: "no-store" });
      if (response.ok) { savedKey = retKey; break; }
      if (response.status !== 401 && response.status !== 403) throw new Error("تعذر إرسال طلب الإرجاع. حاول مرة أخرى لاحقًا.");
    }
    if (!savedKey) throw new Error("لا يمكن إرسال طلب إرجاع لهذا الطلب. تأكد أن الطلب تم تسليمه وأن البيانات مطابقة، وأنك لم تتجاوز الحد الأقصى (5 طلبات إرجاع لكل طلب).");
    const returns = readReturnsHistory(); returns.unshift({ id: savedKey, code, orderId: order.id, status: "New", createdUtc: nowUtc, storeNote: "" }); saveReturnsHistory(returns); renderReturnsHistory();
    message.className = "form-message success"; text(message, `تم إرسال طلب الإرجاع رقم ${code}. تابع حالته من «طلبات الإرجاع».`);
    setTimeout(closeReturns, 2800);
  } catch (error) { fail(error.message || "تعذر إرسال طلب الإرجاع."); }
  finally { state.busy = false; button.disabled = false; button.textContent = "إرسال طلب الإرجاع"; }
}
function setupReturns() {
  const btn = $("returns-open"); if (!btn) return;
  const policy = activeReturnPolicy();
  btn.hidden = !policy;
  renderReturnsHistory();
  if (!policy) return;
  refreshReturnStatuses();
  if (state.returnsBound) return;
  state.returnsBound = true;
  btn.addEventListener("click", () => { openReturns(); });
  $("returns-close").addEventListener("click", closeReturns);
  $("returns-overlay").addEventListener("click", closeReturns);
  $("returns-order").addEventListener("change", () => renderReturnItems(activeReturnPolicy() || { allowPartial: false }));
  $("returns-form").addEventListener("submit", submitReturns);
  $("returns-photo-add").addEventListener("click", () => { $("returns-photos-input").click(); });
  $("returns-photos-input").addEventListener("change", (event) => { handleReturnPhotoFiles(event.target.files); });
  renderReturnPhotos();
}
function text(element, value) { element.textContent = value ?? ""; }
/* Latin digits with a comma separator, the way Egyptian shops price: 34.30, 1,250.00. Two decimals always. */
function money(value) { return `${Number(value || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م`; }
function escapeText(value) { return String(value ?? ""); }
// Offers live in their own nodes (storefrontPublic/<store>/offers and /siteVisibility) so a till save,
// which writes whole product objects and deletes a hidden product, can never erase them.
function offerRuns(offer) {
  if (!offer || typeof offer !== "object") return false;
  const start = Date.parse(offer.startsAt || ""), end = Date.parse(offer.endsAt || "");
  if (!Number.isFinite(end)) return false;                       // an offer with no end never runs
  const now = Date.now();
  if (Number.isFinite(start) && now < start) return false;
  return now < end;
}
function offerPriceFor(product, offer) {
  const base = productPrice(product);
  const value = Number(offer && offer.value);
  if (!(base > 0) || !Number.isFinite(value) || value <= 0) return 0;
  const raw = offer.kind === "percent" ? base * (1 - Math.min(90, value) / 100) : value;
  const price = Math.round(raw * 100) / 100;
  return price > 0 && price < base ? price : 0;                  // never a fake discount
}
// Deepest wins, one only: the product's own offer, then its category, then the shop.
function applyOffers() {
  const offers = state.offers || {}, byCategory = offers._category || {};
  state.products.forEach((product) => {
    const key = String(product.key || product.code || "");
    const chosen = [offers[key], byCategory[product.categoryKey], offers._shop].find(offerRuns);
    const price = chosen ? offerPriceFor(product, chosen) : 0;
    if (price) { product.offerPrice = price; product.offerText = String(chosen.text || "").trim().slice(0, 140); product.offerEndsAt = String(chosen.endsAt || ""); }
    else { delete product.offerPrice; delete product.offerText; delete product.offerEndsAt; }
  });
}
function productPrice(product) { return Number(product.discountPrice) > 0 ? Number(product.discountPrice) : Number(product.price || 0); }
/* A product whose price is missing, not a number, or zero is hidden rather than shown at 0.00, which invites
   an order at zero. It is counted, not silently dropped, so the merchant's own control screen can say how
   many are hidden and why. */
function hasUsablePrice(product) {
  const price = productPrice(product);
  return Number.isFinite(price) && price > 0;
}
function publishSiteStats() {
  const previous = window.SE_SITE_STATS && typeof window.SE_SITE_STATS === "object" ? window.SE_SITE_STATS : {};
  window.SE_SITE_STATS = Object.assign({}, previous, { hiddenNoPrice: Number(state.hiddenNoPrice) || 0 });
}
function discountPercent(product) { const full = Number(product.price || 0), sale = Number(product.discountPrice || 0); return full > 0 && sale > 0 && sale < full ? Math.round((1 - sale / full) * 100) : 0; }
function validImage(value) { return typeof value === "string" && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(value); }
/* Images live in the database as base64. tools/extract-images.mjs also writes each one to
   media/<hash>.<ext> and lists it in media/manifest.json. The page prefers the file when the
   manifest has an entry and keeps the inline image otherwise, so a store whose pictures are
   still inline renders exactly as before. A media/ path stored directly in the database is
   accepted too. */
const MEDIA = new Map();
let mediaPending = null;
function isMediaPath(value) { return typeof value === "string" && /^media\/[a-z0-9]{8,64}\.(jpe?g|png|webp)$/i.test(value); }
function mediaKeyOf(value) { const comma = value.indexOf(","); return `${value.length}:${value.slice(comma + 1, comma + 41)}`; }
function pickImage(list) { if (!Array.isArray(list)) return ""; for (const value of list) { if (validImage(value) || isMediaPath(value)) return value; } return ""; }
function imageSource(value) {
  if (typeof value !== "string" || !value) return "";
  if (isMediaPath(value)) return value;
  if (!validImage(value)) return "";
  return MEDIA.get(mediaKeyOf(value)) || value;
}
function loadMediaManifest() {
  if (mediaPending) return mediaPending;
  mediaPending = fetch("media/manifest.json", { headers: { Accept: "application/json" } })
    .then((response) => (response.ok ? response.json() : null))
    .then((data) => {
      for (const [key, entry] of Object.entries((data && data.images) || {})) {
        const path = typeof entry === "string" ? entry : entry && entry.path;
        if (key && isMediaPath(path)) MEDIA.set(key, path);
      }
      return MEDIA;
    })
    .catch(() => MEDIA);
  return mediaPending;
}
function validVideo(value) { try { const url = new URL(value); return url.protocol === "https:" && /\.(mp4|webm|ogg)$/i.test(url.pathname); } catch { return false; } }

function setBrand() {
  const name = state.settings.storeName?.trim() || "متجر العملاء";
  const logoSource = imageSource(state.settings.logoBase64);
  const hasLogo = !!logoSource;
  document.body.classList.add("store-mode");
  $("app-footer").hidden = false;
  $("header-brand").href = "#products";
  $("header-brand").setAttribute("aria-label", `الانتقال إلى منتجات ${name}`);
  const headerLogo = $("header-logo"); headerLogo.hidden = !hasLogo;
  // A shop's logo is often a wide banner, not a square mark: 720x95 inside a 48px square renders as
  // a hairline. A wide logo gets a wide tile, and the banner's own wordmark replaces the text name
  // instead of being repeated next to it.
  headerLogo.classList.remove("is-wide");
  // A merchant's logo file often carries a lot of empty canvas: artwork parked in one corner of a wide
  // white image makes the header look like a blank box. Trim to the artwork itself, but only when the
  // artwork is clearly smaller than its canvas, and never touch the file.
  const trimLogo = () => {
    try {
      const w = headerLogo.naturalWidth, h = headerLogo.naturalHeight;
      if (!w || !h || headerLogo.dataset.trimmed === "1") return;
      const scale = Math.min(1, 260 / Math.max(w, h));
      const cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale));
      const probe = document.createElement("canvas"); probe.width = cw; probe.height = ch;
      const ctx = probe.getContext("2d"); ctx.drawImage(headerLogo, 0, 0, cw, ch);
      const data = ctx.getImageData(0, 0, cw, ch).data;
      let x0 = cw, x1 = -1, y0 = ch, y1 = -1;
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
        const i = (y * cw + x) * 4;
        if (data[i + 3] < 8) continue;
        const lum = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
        if (lum > 245) continue;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      if (x1 < 0 || y1 < 0) return;
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
      if (bw > cw * 0.85 && bh > ch * 0.85) return;
      const pad = Math.round(Math.max(bw, bh) * 0.05);
      const sx = Math.max(0, x0 - pad), sy = Math.max(0, y0 - pad);
      const sw = Math.min(cw - sx, bw + pad * 2), sh = Math.min(ch - sy, bh + pad * 2);
      const out = document.createElement("canvas");
      out.width = Math.max(1, Math.round(sw / scale)); out.height = Math.max(1, Math.round(sh / scale));
      out.getContext("2d").drawImage(headerLogo, sx / scale, sy / scale, sw / scale, sh / scale, 0, 0, out.width, out.height);
      headerLogo.dataset.trimmed = "1";
      headerLogo.src = out.toDataURL("image/png");
    } catch (e) { /* a logo we cannot read stays exactly as uploaded */ }
  };
  const markWideLogo = () => {
    trimLogo();
    const w = headerLogo.naturalWidth, h = headerLogo.naturalHeight;
    const ratio = h ? w / h : 1;
    const wide = ratio >= 3;
    // Past about 12:1 the artwork cannot be read at header size, so the strip becomes a mark and the
    // store name keeps its place instead of being replaced by an unreadable band.
    const strip = ratio >= 12;
    headerLogo.classList.toggle("is-wide", wide);
    headerLogo.classList.toggle("is-strip", strip);
    // A small logo is never blown up past twice its own width just because the tile allows 190px.
    headerLogo.style.setProperty("--sp-logo-max", wide ? Math.max(88, Math.min(190, w * 2)) + "px" : "190px");
  };
  headerLogo.addEventListener("load", markWideLogo);
  if (headerLogo.complete && headerLogo.naturalWidth) markWideLogo();
  if (hasLogo) { headerLogo.src = logoSource; headerLogo.alt = `شعار ${name}`; headerLogo.style.setProperty("--sp-logo-url", "url(" + JSON.stringify(logoSource) + ")"); }
  const headerName = $("header-brand-name"); headerName.className = "store-brand-name"; text(headerName, name);
  text($("header-brand-subtitle"), "التسوق الإلكتروني");
  text($("store-hero-kicker"), `أهلًا بك في ${name}`); document.title = `${name} | المتجر الإلكتروني`;
}

// Arabic search: shoppers type بيبسى for بيبسي, جبنه for جبنة, كوكا كولا for كوكاكولا.
// Compare on a normalised key with the spaces dropped as a second chance.
function arKey(value) {
  return String(value || "")
    .replace(/[\u064B-\u0652\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/[ىي]/g, "ي").replace(/ؤ/g, "و").replace(/ئ/g, "ي")
    .replace(/\s+/g, " ").trim().toLocaleLowerCase("ar");
}
function arMatch(haystack, query) {
  const q = arKey(query);
  if (!q) return true;
  const h = arKey(haystack);
  return h.includes(q) || h.replace(/\s+/g, "").includes(q.replace(/\s+/g, ""));
}

function renderCategories() {
  const nav = $("category-nav"); nav.replaceChildren();
  const quickNav = $("quick-category-nav"); quickNav.replaceChildren();
  const query = $("category-search-input").value.trim();
  const makeChip = (key, name, allProducts = false, quick = false) => { const chip = document.createElement("button"); chip.className = `${quick ? "quick-category-chip" : "category-chip"} ${state.activeCategory === key ? "active" : ""}`; chip.type = "button"; if (allProducts) chip.innerHTML = '<span class="category-dot"></span><span>كل المنتجات</span>'; else chip.textContent = name; chip.addEventListener("click", () => chooseCategory(key)); return chip; };
  nav.append(makeChip("all", "كل المنتجات", true));
  quickNav.append(makeChip("all", "كل المنتجات", true, true));
  const filtered = state.categories.filter((category) => arMatch(category.name, query));
  for (const category of filtered) {
    nav.append(makeChip(category.key, category.name));
  }
  for (const category of state.categories) quickNav.append(makeChip(category.key, category.name, false, true));
  text($("category-count"), state.categories.length.toLocaleString("en-US"));
  if (filtered.length === 0 && query) { const empty = document.createElement("p"); empty.className = "category-empty"; empty.textContent = "لا يوجد قسم بهذا الاسم"; nav.append(empty); }
}
function chooseCategory(key) { state.activeCategory = key; renderCategories(); renderProducts(); $("category-panel").hidden = true; $("categories-open").setAttribute("aria-expanded", "false"); }

function renderProducts() {
  const query = $("search-input").value.trim();
  const sortMode = $("sp-sort") ? $("sp-sort").value : "featured";
  renderPartialNotice(query, sortMode);
  const visibleCategoryIds = new Set(state.categories.map((item) => item.key));
  // A product filed only under a test-named category still belongs to the shop: keep it in the
  // full list instead of hiding it with the category.
  const products = state.products.filter((product) => product.visible !== false && (visibleCategoryIds.has(product.categoryKey) || isTestCategoryName(product.categoryName)))
    .filter((product) => state.activeCategory === "all" || product.categoryKey === state.activeCategory)
    .filter((product) => arMatch(`${product.name} ${publicDescription(product.description)} ${product.code || ""} ${product.categoryName || ""}`, query));
  if (sortMode === "priceAsc") products.sort((a, b) => productPrice(a) - productPrice(b) || String(a.name).localeCompare(String(b.name), "ar"));
  else if (sortMode === "priceDesc") products.sort((a, b) => productPrice(b) - productPrice(a) || String(a.name).localeCompare(String(b.name), "ar"));
  else if (sortMode === "discount") products.sort((a, b) => discountPercent(b) - discountPercent(a) || productPrice(a) - productPrice(b));
  else if (sortMode === "newest") products.sort((a, b) => (Date.parse(b.updatedAtUtc) || 0) - (Date.parse(a.updatedAtUtc) || 0));
  else if (sortMode === "name") products.sort((a, b) => String(a.name).localeCompare(String(b.name), "ar"));
  const grid = $("product-grid"); grid.replaceChildren();
  // The noun follows the number: منتج واحد, منتجان, 3-10 منتجات, 11-99 منتجًا, 100 / 1001 منتج.
  const productWord = (n) => {
    const r = Math.abs(n) % 100;
    if (r >= 3 && r <= 10) return "منتجات";
    if (r >= 11 && r <= 99) return "منتجًا";
    return "منتج";
  };
  const productCount = products.length === 1 ? "منتج واحد"
    : products.length === 2 ? "منتجان"
    : `${products.length.toLocaleString("en-US")}${state.partial ? "+" : ""} ${productWord(products.length)}`;
  text($("product-count"), productCount);
  text($("section-title"), state.activeCategory === "all" ? "منتجات مختارة لك" : state.categories.find((item) => item.key === state.activeCategory)?.name || "منتجات القسم");
  $("empty-state").hidden = products.length > 0;
  showProductsPaged(grid, products, state.keepShown || 0);
}

/* While the rest of the catalogue is still coming down, a search or a price sort only sees the first page.
   Say so plainly: a search that quietly misses a product is worse than a slow one. */
function renderPartialNotice(query, sortMode) {
  const el = $("partial-notice");
  if (!el) return;
  const sorted = sortMode === "priceAsc" || sortMode === "priceDesc";
  const shown = state.partial && (query || sorted);
  el.hidden = !shown;
  if (!shown) { el.textContent = ""; return; }
  const n = state.products.length.toLocaleString("en-US");
  text(el, query
    ? `البحث دلوقتي في أول ${n} منتج. باقي منتجات المتجر لسه بتنزل، والنتائج هتكمّل لوحدها أول ما تنزل.`
    : `الترتيب بالسعر دلوقتي على أول ${n} منتج. باقي منتجات المتجر لسه بتنزل، والترتيب هيصح على الكل أول ما تنزل.`);
}

// Big stores: draw 48 cards, then 48 more each time the shopper nears the end, instead of every card at once.
// A 1,001-product store used to put about 15,000 elements on the page. The full list stays in state.products,
// so search, sort, category counts and product links still see every product.
const PRODUCT_PAGE = 48;
let productPager = null;
function showProductsPaged(grid, products, keep) {
  if (productPager) { productPager.stop(); productPager = null; }
  let more = document.getElementById("product-more");
  if (more) more.remove();
  let shown = 0, io = null;
  more = document.createElement("div"); more.id = "product-more"; more.className = "product-more"; more.hidden = true;
  const btn = document.createElement("button"); btn.type = "button"; btn.className = "product-more-btn";
  more.append(btn); grid.after(more);
  function label() { btn.textContent = `عرض المزيد (${Math.min(PRODUCT_PAGE, products.length - shown).toLocaleString("en-US")} من ${(products.length - shown).toLocaleString("en-US")} متبقي)`; }
  function next() {
    const end = Math.min(products.length, shown + PRODUCT_PAGE), frag = document.createDocumentFragment();
    for (; shown < end; shown++) frag.append(makeProductCard(products[shown]));
    grid.append(frag);
    more.hidden = shown >= products.length;
    if (!more.hidden) label();
  }
  btn.addEventListener("click", next);
  if ("IntersectionObserver" in window) {
    io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting) && shown < products.length) { next(); io.unobserve(more); io.observe(more); } }, { rootMargin: "700px 0px" });
    io.observe(more);
  }
  productPager = { stop() { if (io) io.disconnect(); more.remove(); }, shown() { return shown; } };
  next();
  while (shown < keep && shown < products.length) next();
  // Without IntersectionObserver the button stays visible; with it, the button is only a fallback.
}

// Import metadata ("الاسم الأصلي: ... | الماركة | الباركود") is not shopper copy: it leaks the
// imported name and barcode and often disagrees with the title. Every place that shows or indexes
// product copy runs through here: the card, the search index, the share preview, the structured
// data, and the payload sent to the product detail frame.
function publicDescription(value) {
  return String(value || "").split("|").map((part) => part.trim())
    .filter((part) => part && !/الاسم الأصلي|الباركود|الماركة|barcode|original name/i.test(part))
    .join(" · ");
}

// Test-named categories are scaffolding, never shopper content.
function isTestCategoryName(name) {
  const value = String(name || "").trim();
  return !value || /^(تست|test|تجريب|dummy|asdf|qwe|xxx)/i.test(value) || /(^|\s)تست\s*\d*$/.test(value);
}

function makeProductCard(product) {
  const card = document.createElement("article"); card.className = "product-card";
  card.addEventListener("click", (event) => { if (!event.target.closest("button")) openProductDetails(product); });
  const image = document.createElement("button"); image.className = "product-image"; image.type = "button"; image.setAttribute("aria-label", `عرض تفاصيل ${product.name}`); image.addEventListener("click", () => openProductDetails(product));
  const firstImage = imageSource(pickImage(product.images));
  if (firstImage) { const img = document.createElement("img"); img.src = firstImage; img.alt = escapeText(product.name); img.loading = "lazy"; img.decoding = "async"; img.classList.add("pimg"); const shown = () => img.classList.add("is-in"); if (img.complete) shown(); else { img.addEventListener("load", shown, { once: true }); img.addEventListener("error", shown, { once: true }); } image.append(img); }
  else { const empty = document.createElement("span"); empty.className = "image-placeholder"; empty.setAttribute("aria-hidden", "true"); empty.innerHTML = '<svg viewBox="0 0 80 80"><rect x="13" y="18" width="54" height="48" rx="8"/><path d="m18 57 17-18 11 11 8-8 13 16M29 31h.01"/></svg>'; image.append(empty); }
  if (Number(product.discountPrice) > 0 && Number(product.price) > 0) { const discount = Math.max(1, Math.round((1 - Number(product.discountPrice) / Number(product.price)) * 100)); const badge = document.createElement("span"); badge.className = "discount-badge"; badge.textContent = `خصم ${discount}%`; image.append(badge); }
  if (Array.isArray(product.images) && product.images.length > 1) { const count = document.createElement("span"); count.className = "photo-count"; count.textContent = `${product.images.length} صور`; image.append(count); }
  if (validVideo(product.videoUrl)) { const badge = document.createElement("span"); badge.className = "video-badge"; badge.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 9 6-9 6z"></path></svg> فيديو'; image.append(badge); }
  const info = document.createElement("div"); info.className = "product-info";
  const category = document.createElement("span"); category.className = "product-category"; category.textContent = escapeText(isTestCategoryName(product.categoryName) ? "" : product.categoryName); category.hidden = isTestCategoryName(product.categoryName);
  const name = document.createElement("button"); name.type = "button"; name.className = "product-name"; name.textContent = escapeText(product.name); name.addEventListener("click", () => openProductDetails(product));
  const description = document.createElement("p"); description.className = "product-description"; const publicText = publicDescription(product.description); description.textContent = escapeText(publicText); description.hidden = !publicText;
  const prices = document.createElement("div"); prices.className = "price-line";
  const offerPrice = Number(product.offerPrice) > 0 ? Number(product.offerPrice) : 0;
  const shownPrice = offerPrice || productPrice(product);
  const current = document.createElement("strong"); current.className = "current-price"; current.textContent = money(shownPrice); prices.append(current);
  const strikePrice = offerPrice ? productPrice(product) : (Number(product.discountPrice) > 0 ? Number(product.price) : 0);
  if (strikePrice > shownPrice) { const old = document.createElement("del"); old.className = "old-price"; old.textContent = money(strikePrice); prices.append(old); }
  if (offerPrice && product.offerText) { const offer = document.createElement("p"); offer.className = "offer-text"; offer.textContent = product.offerText; prices.append(offer); }
  const actions = document.createElement("div"); actions.className = "product-actions";
  const details = document.createElement("button"); details.className = "details-button"; details.type = "button"; details.textContent = "التفاصيل"; details.addEventListener("click", () => openProductDetails(product));
  const add = document.createElement("button"); add.className = "add-cart"; add.type = "button"; add.setAttribute("aria-label", `أضف ${product.name} إلى السلة`); add.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h2l2.2 11.2a2 2 0 0 0 2 1.6h8.3a2 2 0 0 0 1.9-1.4L21 8H6"></path><path d="M12.5 8v6M9.5 11h6"></path></svg>'; add.addEventListener("click", () => addToCart(product.code));
  actions.append(details, add); info.append(category, name, description, prices, actions); card.append(image, info); return card;
}

// ---------- shareable product links (?store=<key>&p=<product key>) ----------
function storeTitle() { return `${state.settings.storeName?.trim() || "متجر العملاء"} | المتجر الإلكتروني`; }
function productLink(product) {
  const url = new URL(location.href);
  url.searchParams.set("store", storeId);
  const key = String(product?.key || product?.code || "").trim();
  if (key) url.searchParams.set("p", key); else url.searchParams.delete("p");
  url.hash = "";
  return url.toString();
}
function setMeta(property, value) {
  const node = document.querySelector(`meta[property="${property}"]`);
  if (node && value) node.setAttribute("content", value);
}
function applyProductMeta(product) {
  document.title = `${product.name} · ${state.settings.storeName?.trim() || "متجر"}`;
  setMeta("og:title", `${product.name} — ${state.settings.storeName?.trim() || "متجر"}`);
  setMeta("og:description", publicDescription(product.description).trim().slice(0, 180) || `اطلب ${product.name} من ${state.settings.storeName?.trim() || "المتجر"}.`);
}
function clearProductMeta() { document.title = storeTitle(); setMeta("og:title", state.settings.storeName?.trim() || "متجر العملاء"); }
function setProductParam(product) {
  try { const url = new URL(location.href); if (product) url.searchParams.set("p", String(product.key || product.code || "")); else url.searchParams.delete("p"); history.replaceState(null, "", url); } catch {}
}
function injectJsonLd(id, data) {
  let node = document.getElementById(id);
  if (!node) { node = document.createElement("script"); node.type = "application/ld+json"; node.id = id; document.head.append(node); }
  node.textContent = JSON.stringify(data).replace(/</g, "\\u003c");
}
/* The toast is docked to the bottom of the screen, so it has to clear whatever is docked there:
   the cart bar on the store page, or the drawer's total and checkout button when the cart is open.
   A confirmation that sits on the primary button is a confirmation the customer cannot act on. */
function toastBottomInset() {
  const drawer = $("cart-drawer");
  if (drawer && drawer.classList.contains("open")) {
    const bottom = drawer.querySelector(".cart-bottom");
    const height = bottom ? bottom.getBoundingClientRect().height : 0;
    if (height > 0) return height + 14;
  }
  const bar = document.getElementById("se-cartbar");
  if (bar && !document.body.classList.contains("lock-scroll")) {
    const height = bar.getBoundingClientRect().height;
    if (height > 0) return height + 12;
  }
  return 0;
}
function placeToast() {
  const host = document.getElementById("se-toast"); if (!host) return;
  host.style.bottom = `${26 + toastBottomInset()}px`;
}
function toast(message) {
  let host = document.getElementById("se-toast");
  if (!host) { host = document.createElement("div"); host.id = "se-toast"; host.className = "se-toast"; host.setAttribute("role", "status"); document.body.append(host); }
  host.textContent = message; host.classList.add("show"); placeToast();
  clearTimeout(host._timer); host._timer = setTimeout(() => host.classList.remove("show"), 2600);
}

/* The merchant can close his shop from the till: storefrontDirectory/<store>/closed + closedReason (200 chars).
   Closed is a state on the page, never an error page: the products, the prices and the reason stay visible, and
   only ordering stops. A customer arriving from a WhatsApp product link should know the shop exists and will reopen. */
function closedInfo(entry) {
  const closed = !!(entry && entry.closed === true);
  return {
    active: closed,
    reason: closed && typeof entry.closedReason === "string" ? entry.closedReason.trim().slice(0, 200) : "",
    since: closed && typeof entry.closedAtUtc === "string" ? entry.closedAtUtc.trim().slice(0, 40) : ""
  };
}
function orderingBlocked() { return !!(state.closed && state.closed.active); }
/* The product frame is its own document: it needs the closed state with the payload, and again whenever it changes. */
function frameMessage() { return { type: "sales-express-frame", payload: Object.assign({}, state.framePayload || {}, { closed: state.closed }) }; }
function closedSentence() {
  const reason = (state.closed && state.closed.reason) || "";
  return reason ? `المتجر مقفول مؤقتًا: ${reason}` : "المتجر مقفول مؤقتًا ومش بيستقبل طلبات دلوقتي.";
}
function ensureClosedBanner() {
  let bar = $("closed-banner");
  if (bar) return bar;
  const view = $("storefront-view"); if (!view) return null;
  bar = document.createElement("div");
  bar.id = "closed-banner"; bar.className = "closed-banner wrap"; bar.hidden = true;
  bar.innerHTML = '<div class="closed-card" role="status"><span class="closed-dot" aria-hidden="true"></span><div class="closed-copy"><b id="closed-title">المتجر مقفول مؤقتًا</b><p id="closed-reason"></p><small id="closed-since" class="closed-since" hidden></small></div></div>';
  const appbar = $("sp-appbar");
  if (appbar && appbar.parentNode === view) appbar.after(bar); else view.prepend(bar);
  return bar;
}
function closedNoteHost(id, className, anchor, before) {
  let note = $(id);
  if (note || !anchor) return note;
  note = document.createElement("p"); note.id = id; note.className = className;
  if (before) anchor.before(note); else anchor.prepend(note);
  return note;
}
function renderClosedState() {
  const bar = ensureClosedBanner();
  const closed = !!(state.closed && state.closed.active);
  if (bar) {
    bar.hidden = !closed;
    if (closed) {
      text($("closed-title"), "المتجر مقفول مؤقتًا");
      text($("closed-reason"), state.closed.reason || "المتجر مش بيستقبل طلبات دلوقتي. جرّب تاني بعد شوية.");
      /* The customer reads when the shop paused, not just why: "closed since Tuesday" answers the question
         "should I come back later" that a bare reason does not. A date the till did not write stays hidden. */
      const since = $("closed-since");
      if (since) {
        const stamp = Date.parse(state.closed.since || "");
        const when = Number.isFinite(stamp) ? new Date(stamp).toLocaleString("ar-EG-u-nu-latn", { dateStyle: "medium", timeStyle: "short" }) : "";
        since.hidden = !when;
        since.textContent = when ? `مقفول من ${when}` : "";
      }
    }
  }
  // The reason sits where the customer would press, not only at the top of the page.
  const cartNote = closedNoteHost("cart-closed-note", "closed-note", $("checkout-open"), true);
  if (cartNote) { cartNote.hidden = !closed; cartNote.textContent = closed ? closedSentence() : ""; }
  const coNote = closedNoteHost("checkout-closed-note", "closed-note", $("checkout-form"), false);
  if (coNote) { coNote.hidden = !closed; coNote.textContent = closed ? closedSentence() : ""; }
  const submit = $("submit-order"); if (submit) submit.disabled = closed;
  const open = $("checkout-open"); if (open) open.disabled = closed || state.cart.size === 0;
  const heroCta = document.querySelector('#sp-actions a[href="#products"]');
  if (heroCta) heroCta.textContent = closed ? "اتفرج على المنتجات ←" : "ابدأ التسوق ←";
  const frame = $("store-frame");
  if (state.framePayload && frame && frame.contentWindow && frame.src !== "about:blank") { try { frame.contentWindow.postMessage(frameMessage(), location.origin); } catch (e) { /* the frame re-asks on open */ } }
  document.documentElement.classList.toggle("store-closed", closed);
}
function applyClosed(entry) { state.closed = closedInfo(entry); renderClosedState(); }
/* One tiny read when the tab comes back and once before an order goes out: a shop that closes while a customer
   has the page open must stop taking orders, without polling the database every few seconds. */
async function refreshClosedState() {
  if (!safeId.test(storeId || "")) return;
  try {
    /* One read of the whole directory entry, not two field reads: the entry also carries closedAtUtc, and a
       shop that closes while the page is open has to show the same "since" as a page opened after it closed. */
    const entry = await read(`storefrontDirectory/${storeId}`);
    const adminStatus = entry && typeof entry === "object" ? entry.status : null;
    if (adminStatus === "suspended" || adminStatus === "banned") { showStoreStatusScreen(adminStatus, state.settings && state.settings.storeName); return; }
    const wasClosed = orderingBlocked();
    applyClosed(entry);
    if (orderingBlocked() && !wasClosed) toast(closedSentence());
  } catch (e) { /* offline or unreadable: keep whatever the page already shows */ }
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") refreshClosedState(); });
// Pre-sale questions are where Egyptian shops lose the sale: put the customer in the store's own
// WhatsApp with the product and its link already written, so the shop knows what is being asked about.
function askAboutProduct(code) {
  const product = state.products.find((item) => item.code === code) || state.openProduct;
  const number = whatsappNumber(state.settings?.phoneNumber);
  if (!product || !number) { toast("المتجر لم يضف رقم واتساب بعد"); return; }
  const lines = [`استفسار عن: ${product.name}`, `السعر: ${money(productPrice(product))}`, `الرابط: ${productLink(product)}`];
  window.open(`https://wa.me/${number}?text=${encodeURIComponent(lines.join("\n"))}`, "_blank", "noopener");
}

async function shareProduct(code) {
  const product = state.products.find((item) => item.code === code) || state.openProduct;
  if (!product) return;
  const url = productLink(product);
  const data = { title: product.name, text: `${product.name} — ${money(productPrice(product))}`, url };
  try {
    if (navigator.share) { await navigator.share(data); return; }
    await navigator.clipboard.writeText(url); toast("تم نسخ رابط المنتج");
  } catch (error) {
    if (error && error.name === "AbortError") return;
    try { await navigator.clipboard.writeText(url); toast("تم نسخ رابط المنتج"); } catch { toast(url); }
  }
}

function openFrame(payload) {
  state.framePayload = payload; $("frame-overlay").hidden = false; document.body.classList.add("lock-scroll");
  const store = payload.view === "store" ? (payload.store || {}) : { storeName: payload.storeName, logoBase64: payload.logoBase64 || payload.product?.storeLogoBase64 };
  const frameLogo = $("frame-brand-logo"); const logoSource = imageSource(store.logoBase64); const hasLogo = !!logoSource;
  frameLogo.hidden = !hasLogo;
  // No logo means no src at all: an empty src makes the browser request the page itself and fail.
  if (hasLogo) { frameLogo.src = logoSource; frameLogo.alt = `شعار ${store.storeName || "المتجر"}`; } else { frameLogo.removeAttribute("src"); frameLogo.alt = ""; }
  text($("frame-brand-name"), store.storeName || "تفاصيل المنتج");
  const frame = $("store-frame");
  const sendPayload = () => { if (state.framePayload && frame.src !== "about:blank") frame.contentWindow.postMessage(frameMessage(), location.origin); };
  frame.onload = () => { sendPayload(); framePayloadRetry = 0; const retry = () => { if (!state.framePayload || framePayloadRetry++ >= 12) return; sendPayload(); setTimeout(retry, 160); }; setTimeout(retry, 160); };
  frame.src = "product-frame.html?v=20261204bc";
}
// Recently viewed: a shopper who comes back should not have to find the item again.
const recentStorageKey = () => `sales-express-recent:${storeId}`;
function readRecent() { try { const data = JSON.parse(localStorage.getItem(recentStorageKey()) || "[]"); return Array.isArray(data) ? data : []; } catch { return []; } }
function rememberViewed(product) {
  if (!product || !product.code) return;
  const entry = { code: product.code, name: product.name || "", image: imageSource(pickImage(product.images)) };
  const list = readRecent().filter((item) => item.code !== entry.code);
  list.unshift(entry);
  try { localStorage.setItem(recentStorageKey(), JSON.stringify(list.slice(0, 8))); } catch {}
}
function renderRecent() {
  const existing = document.getElementById("se-recent");
  const items = readRecent().filter((item) => state.products.some((product) => product.code === item.code));
  if (!items.length) { if (existing) existing.remove(); return; }
  const wrap = existing || document.createElement("section");
  wrap.id = "se-recent"; wrap.className = "se-recent wrap";
  wrap.replaceChildren();
  const head = document.createElement("div"); head.className = "se-recent-head";
  const title = document.createElement("h2"); title.textContent = "شوهدت مؤخرًا";
  const clear = document.createElement("button"); clear.type = "button"; clear.className = "se-recent-clear"; clear.textContent = "مسح";
  clear.addEventListener("click", () => { try { localStorage.removeItem(recentStorageKey()); } catch {} renderRecent(); });
  head.append(title, clear); wrap.append(head);
  const row = document.createElement("div"); row.className = "se-recent-row";
  items.slice(0, 8).forEach((item) => {
    const button = document.createElement("button"); button.type = "button"; button.className = "se-recent-card";
    button.setAttribute("aria-label", `عرض ${item.name}`);
    if (item.image) { const img = document.createElement("img"); img.src = imageSource(item.image); img.alt = ""; img.loading = "lazy"; button.append(img); }
    else { const ph = document.createElement("span"); ph.className = "se-recent-ph"; ph.textContent = (item.name || "?").trim().charAt(0); button.append(ph); }
    const label = document.createElement("span"); label.className = "se-recent-name"; label.textContent = item.name || "";
    button.append(label);
    button.addEventListener("click", () => { const product = state.products.find((p) => p.code === item.code); if (product) openProductDetails(product); });
    row.append(button);
  });
  wrap.append(row);
  if (!existing) { const anchor = document.getElementById("products"); if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(wrap, anchor); }
}

function openProductDetails(product, options = {}) {
  state.openProduct = product;
  const related = state.products
    .filter((item) => item.code !== product.code && item.visible !== false && item.categoryKey === product.categoryKey)
    .slice(0, 6)
    .map((item) => ({ code: item.code, name: item.name, price: item.price, discountPrice: item.discountPrice, offerPrice: item.offerPrice || 0, offerText: item.offerText || "", image: imageSource(pickImage(item.images)) }));
  const frameLogoSource = imageSource(state.settings.logoBase64);
  const frameImages = (Array.isArray(product.images) ? product.images : []).map(imageSource).filter(Boolean);
  // The detail frame renders its own copy, so it gets the shopper-safe text and never the import metadata.
  const publicCopy = (value) => (typeof value === "string" ? publicDescription(value) : value);
  openFrame({ view: "product", product: { ...product, description: publicCopy(product.description), notes: publicCopy(product.notes), details: publicCopy(product.details), specifications: publicCopy(product.specifications), images: frameImages, storeLogoBase64: frameLogoSource }, related, storeName: state.settings.storeName, logoBase64: frameLogoSource });
  applyProductMeta(product);
  rememberViewed(product); renderRecent();
  injectJsonLd("se-product-schema", {
    "@context": "https://schema.org", "@type": "Product",
    name: String(product.name || ""), sku: String(product.code || ""), description: publicDescription(product.description).slice(0, 500) || undefined,
    category: String(product.categoryName || "") || undefined,
    offers: { "@type": "Offer", price: String(Number(product.offerPrice) > 0 ? Number(product.offerPrice) : productPrice(product)), priceCurrency: "EGP", availability: "https://schema.org/InStock", url: productLink(product), priceValidUntil: Number(product.offerPrice) > 0 && product.offerEndsAt ? new Date(product.offerEndsAt).toISOString() : undefined }
  });
  if (!options.keepUrl) setProductParam(product);
}
function openStoreDetails() { openFrame({ view: "store", store: { ...state.settings, logoBase64: imageSource(state.settings.logoBase64) } }); }
function closeFrame() { framePayloadRetry = 0; $("frame-overlay").hidden = true; $("store-frame").src = "about:blank"; state.framePayload = null; state.openProduct = null; clearProductMeta(); setProductParam(null); if (!$("cart-drawer").classList.contains("open") && !$("checkout-modal").classList.contains("open")) document.body.classList.remove("lock-scroll"); }

function addToCart(code, quantity = 1) {
  if (orderingBlocked()) { toast(closedSentence()); renderClosedState(); return; }
  const current = state.cart.get(code);
  const amount = Math.max(1, Math.min(99, Number(quantity) || 1));
  state.cart.set(code, { product: current?.product || state.products.find((item) => item.code === code), quantity: Math.min(99, (current?.quantity || 0) + amount) });
  renderCart();
  const product = state.products.find((item) => item.code === code);
  toast(`تمت إضافة ${product ? product.name : "المنتج"} إلى السلة`);
}
function changeQuantity(code, delta) { const entry = state.cart.get(code); if (!entry) return; entry.quantity += delta; if (entry.quantity <= 0) state.cart.delete(code); renderCart(); }
function renderCart() {
  const host = $("cart-items"); host.replaceChildren();
  let count = 0; let total = 0;
  for (const [code, entry] of state.cart) {
    count += entry.quantity; total += productPrice(entry.product) * entry.quantity;
    const row = document.createElement("div"); row.className = "cart-row";
    const image = document.createElement("img"); image.className = "cart-thumb"; image.alt = ""; image.src = imageSource(pickImage(entry.product.images));
    const details = document.createElement("div"); const name = document.createElement("div"); name.className = "cart-row-name"; name.textContent = escapeText(entry.product.name);
    const price = document.createElement("div"); price.className = "cart-row-price"; price.textContent = money(productPrice(entry.product));
    const controls = document.createElement("div"); controls.className = "quantity-control";
    const minus = document.createElement("button"); minus.type = "button"; minus.textContent = "−"; minus.setAttribute("aria-label", "تقليل الكمية"); minus.addEventListener("click", () => changeQuantity(code, -1));
    const quantity = document.createElement("span"); quantity.textContent = entry.quantity.toLocaleString("en-US");
    const plus = document.createElement("button"); plus.type = "button"; plus.textContent = "+"; plus.setAttribute("aria-label", "زيادة الكمية"); plus.addEventListener("click", () => changeQuantity(code, 1)); controls.append(minus, quantity, plus); details.append(name, price, controls);
    const remove = document.createElement("button"); remove.className = "remove-item"; remove.type = "button"; remove.textContent = "×"; remove.setAttribute("aria-label", "إزالة المنتج"); remove.addEventListener("click", () => { state.cart.delete(code); renderCart(); });
    row.append(image, details, remove); host.append(row);
  }
  if (count === 0) {
    const empty = document.createElement("div"); empty.className = "cart-empty-box";
    const line = document.createElement("p"); line.className = "cart-empty"; line.textContent = "سلتك فارغة. أضف بعض المنتجات لتبدأ.";
    const browse = document.createElement("button"); browse.type = "button"; browse.className = "cart-browse"; browse.textContent = "تصفح المنتجات";
    browse.addEventListener("click", () => { closeCart(); const anchor = $("products"); if (anchor) anchor.scrollIntoView({ behavior: "smooth", block: "start" }); });
    empty.append(line, browse); host.append(empty);
  }
  text($("cart-count"), count.toLocaleString("en-US")); text($("cart-total"), money(total)); text($("checkout-total"), money(total)); state.quotedTotal = count > 0 ? total : null; $("checkout-open").disabled = count === 0 || orderingBlocked(); renderClosedState();
  saveCart();
  renderCartBar(count, total);
}

// A shopper deep in the grid should not have to scroll back up to see what the cart holds.
function renderCartBar(count, total) {
  let bar = document.getElementById("se-cartbar");
  const storefrontVisible = !$("storefront-view").hidden;
  if (!count || !storefrontVisible) { if (bar) bar.remove(); return; }
  if (!bar) {
    bar = document.createElement("button"); bar.id = "se-cartbar"; bar.type = "button"; bar.className = "se-cartbar";
    bar.addEventListener("click", openCart);
    document.body.append(bar);
  }
  bar.replaceChildren();
  const label = document.createElement("span"); label.className = "se-cartbar-label";
  label.textContent = `${count.toLocaleString("en-US")} في السلة`;
  const amount = document.createElement("strong"); amount.className = "se-cartbar-total"; amount.textContent = money(total);
  const go = document.createElement("span"); go.className = "se-cartbar-go"; go.textContent = "عرض السلة ←";
  bar.append(label, amount, go); placeToast();
}

// Opening the cart is itself the feedback, so a toast still on screen is dismissed rather than
// floated over the drawer: nothing inside the cart is ever covered by a message about the cart.
function dismissToast() { const host = document.getElementById("se-toast"); if (!host) return; host.classList.remove("show"); clearTimeout(host._timer); }
function openCart() { $("cart-overlay").hidden = false; $("cart-drawer").classList.add("open"); $("cart-drawer").setAttribute("aria-hidden", "false"); document.body.classList.add("lock-scroll"); dismissToast(); }
function closeCart() { $("cart-overlay").hidden = true; $("cart-drawer").classList.remove("open"); $("cart-drawer").setAttribute("aria-hidden", "true"); document.body.classList.remove("lock-scroll"); placeToast(); }
function renderCheckoutItems() {
  const host = $("checkout-items"); if (!host) return;
  host.replaceChildren();
  let count = 0;
  for (const [code, entry] of state.cart) {
    count += entry.quantity;
    const row = document.createElement("div"); row.className = "co-item";
    // A product with no photo gets an empty tile, never an img with no src: an empty src makes the
    // browser draw a broken-image icon in the middle of the customer's order summary.
    const source = imageSource(pickImage(entry.product.images));
    let img;
    if (source) { img = document.createElement("img"); img.className = "co-thumb"; img.alt = ""; img.src = source; }
    else { img = document.createElement("span"); img.className = "co-thumb is-empty"; img.setAttribute("aria-hidden", "true"); }
    const name = document.createElement("span"); name.className = "co-name"; name.textContent = escapeText(entry.product.name);
    const qty = document.createElement("b"); qty.className = "co-qty"; qty.textContent = "×" + entry.quantity.toLocaleString("en-US");
    const shownUnit = productPrice(entry.product);
    // سعر الوحدة اللي الزبون شايفه دلوقتي هو اللي بيتسجل مع السطر وقت الطلب، مش حساب جديد وقت الإرسال.
    if (Number.isFinite(shownUnit)) entry.shownUnitPrice = shownUnit; else delete entry.shownUnitPrice;
    const price = document.createElement("span"); price.className = "co-price"; price.textContent = money(shownUnit * entry.quantity);
    // سعر الوحدة بيتكتب تحت الاسم لما الكمية أكتر من واحد: من غير كده «×2» جنب رقم بيبان إنه الرقم × 2،
    // والزبون مش هيعرف هو بيدفع كام للواحدة على آخر شاشة قبل ما يبعت.
    const details = document.createElement("div"); details.className = "co-details";
    details.append(name);
    if (entry.quantity > 1 && Number.isFinite(shownUnit)) { const unit = document.createElement("span"); unit.className = "co-unit"; unit.textContent = money(shownUnit) + " للوحدة"; details.append(unit); }
    row.append(img, details, qty, price); host.append(row);
  }
  host.hidden = count === 0;
}
/* حالة الدفع بتتقال قبل الزرار: الزبون يعرف إنه هيدفع عند الاستلام وهو لسه بيقرا، مش بعد ما يبعت. */
async function refreshPayNote() {
  const note = $("checkout-paynote"); if (!note) return;
  const available = await paymentAvailability();
  if (available === null) { note.hidden = true; note.textContent = ""; return; }
  note.hidden = false;
  note.textContent = available
    ? "الدفع بالكارت متاح بعد تسجيل الطلب."
    : "الدفع عند الاستلام — المتجر مش مفعّل عنده الدفع أونلاين.";
}
function openCheckout() { if (orderingBlocked()) { toast(closedSentence()); return; } closeCart(); renderCheckoutItems(); refreshPayNote(); $("checkout-overlay").hidden = false; $("checkout-modal").classList.add("open"); $("checkout-modal").setAttribute("aria-hidden", "false"); document.body.classList.add("lock-scroll"); $("checkout-modal").querySelector("input")?.focus(); }
function lockCheckoutAfterOrder() {
  const form = $("checkout-form"); if (!form) return;
  for (const node of form.querySelectorAll("label, #submit-order")) node.hidden = true;
}
function unlockCheckoutAfterOrder() {
  const form = $("checkout-form"); if (!form) return;
  for (const node of form.querySelectorAll("label, #submit-order")) node.hidden = false;
  const placed = $("order-placed-actions"); if (placed) placed.remove();
}
function showOrderPlacedButton() {
  const modal = $("checkout-modal"); if (!modal || $("order-placed-actions")) return;
  const box = document.createElement("div"); box.id = "order-placed-actions"; box.className = "order-placed-actions";
  const go = document.createElement("button"); go.type = "button"; go.className = "primary-button full"; go.textContent = "اعرض طلباتي";
  go.addEventListener("click", () => { closeCheckout(); const target = $("customer-orders"); if (target) target.scrollIntoView({ behavior: "smooth", block: "start" }); });
  box.append(go); modal.append(box);
}
function closeCheckout() { unlockCheckoutAfterOrder(); $("checkout-overlay").hidden = true; $("checkout-modal").classList.remove("open"); $("checkout-modal").setAttribute("aria-hidden", "true"); document.body.classList.remove("lock-scroll"); }

// A WhatsApp handoff lets the customer reach the shop with the order details already written.
function whatsappNumber(raw) {
  let digits = String(raw || "").replace(/[^0-9]/g, "");
  if (!digits) return "";
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0")) digits = "20" + digits.replace(/^0+/, "");
  return digits.length >= 10 && digits.length <= 15 ? digits : "";
}
function noPhoneSentence() { const line = document.createElement("span"); line.className = "no-phone-note"; line.textContent = "المتجر هيتواصل معاك على الرقم اللي كتبته."; return line; }
function whatsappOrderLink(orderId, form, entries, total) {
  const number = whatsappNumber(state.settings?.phoneNumber);
  if (!number || !orderId) return null;
  const storeName = state.settings.storeName?.trim() || "المتجر";
  const lines = [`طلب جديد من ${storeName}`, `رقم الطلب: ${orderId}`];
  for (const entry of entries) {
    const product = state.cart.get(entry.code)?.product;
    lines.push(`• ${product?.name || entry.code} × ${entry.quantity}`);
  }
  lines.push(`الإجمالي: ${money(total)}`, `الاسم: ${String(form.get("customerName") || "").trim()}`, `الهاتف: ${String(form.get("phone") || "").trim()}`, `العنوان: ${String(form.get("address") || "").trim()}`);
  const note = String(form.get("notes") || "").trim();
  if (note) lines.push(`ملاحظات: ${note}`);
  const link = document.createElement("a");
  link.className = "wa-order-link"; link.target = "_blank"; link.rel = "noopener noreferrer";
  link.href = `https://wa.me/${number}?text=${encodeURIComponent(lines.join("\n"))}`;
  link.textContent = "أرسل تفاصيل الطلب على واتساب المتجر";
  return link;
}

async function submitCheckout(event) {
  event.preventDefault(); if (state.busy || state.cart.size === 0) return;
  // Read the form before the first await: once the event has finished dispatching, currentTarget
  // is null, and every submission threw before a single byte left the page.
  const formElement = event.currentTarget;
  const form = new FormData(formElement);
  await refreshClosedState();
  if (orderingBlocked()) { const blocked = $("checkout-message"); blocked.className = "form-message error"; text(blocked, closedSentence()); return; } const entries = Array.from(state.cart, ([code, entry]) => ({ code, quantity: entry.quantity }));
  // الباركود هو المفتاح: مفتاح فايربيز بيتغير مع أي نسخة أو استرجاع للكتالوج، والباركود هو اللي
  // بيفضل معناه واحد في نسخة الموقع وفي قاعدة المحل نفسها، فالسطر بيتبعت بالباركود. سطر من غير
  // باركود مابيتعبتش، والزبون بيتقاله.
  const items = entries.map(({ code, quantity }) => {
    const entry = state.cart.get(code);
    const line = { code: String(code), quantity };
    // السعر اللي اتشاف للسطر وقت ما اتفرز. لو مفيش، الحقل مش بيتبعت: سعر مخمّن أسوأ من سعر غايب.
    if (entry && Number.isFinite(entry.shownUnitPrice)) line.unitPrice = entry.shownUnitPrice;
    return line;
  });
  const unidentified = entries.filter(({ code }) => !String(code || "").trim());
  const cancelToken = (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`).replaceAll("-", "");
  const button = $("submit-order"); const message = $("checkout-message"); state.busy = true; button.disabled = true; button.innerHTML = '<span class="spinner"></span> جارٍ إرسال الطلب'; message.className = "form-message"; text(message, "");
  try {
    if (unidentified.length) throw new Error("في صنف في السلة ماقدرناش نحدده في كتالوج المتجر. شيله من السلة وجرّب تاني.");
    const createdAtUtc = new Date().toISOString();
    const order = await createOrder({
      storeId,
      customerName: String(form.get("customerName")).trim(),
      phone: String(form.get("phone")).trim(),
      address: String(form.get("address")).trim(),
      notes: String(form.get("notes") || "").trim(),
      items,
      // الرقم اللي الزبون شافه بعينه على الشاشة وقت الطلب، مش حساب تاني وقت الإرسال: الخدمة بتسعّر
      // من عندها، والسجل بيفضل فيه اللي اتوعد بيه. لو الزبون ماشافش إجمالي، الحقل مش بيتبعت خالص.
      ...(state.quotedTotal == null ? {} : { quotedTotal: state.quotedTotal }),
      cancelToken
    });
    // الرقم اللي بيتعرض وبيتدفع هو رقم الخدمة زي ما رجع، مش جمع المتصفح.
    const serverTotal = order.total;
    const history = readOrderHistory(); history.unshift({ id: order.orderId, cancelToken, createdAtUtc, itemCount: entries.length, total: serverTotal, status: "New", phone: String(form.get("phone")).trim(), items: entries.map(({ code, quantity }) => ({ code, name: state.cart.get(code).product.name, quantity })) }); saveOrderHistory(history); renderOrderHistory();
    const whatsapp = whatsappOrderLink(order.orderId, form, entries, serverTotal);
    state.cart.clear(); renderCart(); text($("checkout-total"), money(serverTotal)); formElement.reset();
    // The order is in, so the fields and the send button are retired: a received order must not be
    // sendable twice, and what is left is the confirmation, its number and the way to «طلباتي».
    lockCheckoutAfterOrder(); showOrderPlacedButton();
    // الطلب اتسجل، فالسطر اللي فوق الزرار (الدفع عند الاستلام) بقى مكرر: نفس الجملة بتيجي في التأكيد.
    const preNote = $("checkout-paynote"); if (preNote) { preNote.hidden = true; preNote.textContent = ""; }
    message.className = "form-message success";
    text(message, `تم استلام طلبك رقم ${String(order.orderId).slice(-7)}. الإجمالي من المتجر ${money(serverTotal)}.`);
    const paysOnline = !!(order.payment && order.payment.available === true);
    const payNote = document.createElement("span"); payNote.className = "checkout-paynote";
    payNote.textContent = paysOnline
      ? "الدفع بالكارت بيبدأ دلوقتي، والطلب بيفضل غير مدفوع لحد ما البنك يأكد."
      : "الدفع عند الاستلام: المتجر مش مفعّل عنده الدفع أونلاين.";
    message.append(document.createElement("br"), payNote);
    // No WhatsApp number means the number the customer typed is the only way the shop can reach
    // them, so say that rather than leaving a confirmation with no channel at all.
    if (whatsapp) message.append(document.createElement("br"), whatsapp);
    else message.append(document.createElement("br"), noPhoneSentence());
    if (paysOnline) await startPayment(order);
  } catch (error) {
    message.className = "form-message error";
    text(message, error.message || "تعذر إرسال الطلب. حاول مرة أخرى.");
    if (error && error.catalogueChanged) {
      const refresh = document.createElement("button"); refresh.type = "button"; refresh.className = "checkout-refresh"; refresh.textContent = "حدّث السلة";
      refresh.addEventListener("click", () => location.reload());
      message.append(document.createElement("br"), refresh);
    }
  }
  finally { state.busy = false; button.disabled = false; button.textContent = "إرسال الطلب"; }
}

// Remember the last store that actually loaded so a mistyped or edited URL brings the
// customer back to the same store instead of the marketing page or another store.
const lastStoreKey = "sales-express-last-store";
function readLastStore() {
  try { const id = sessionStorage.getItem(lastStoreKey) || localStorage.getItem(lastStoreKey) || ""; return safeId.test(id) ? id : ""; } catch { return ""; }
}
function rememberStore(id) { try { sessionStorage.setItem(lastStoreKey, id); localStorage.setItem(lastStoreKey, id); } catch {} }
const recentStoresKey = "sales-express-recent-stores";
// The directory reads this list for its "متاجر زرتها مؤخرًا" strip, so a returning visitor jumps straight back.
function recordRecentStore(id, name) {
  const label = String(name || "").trim().slice(0, 80);
  if (!safeId.test(id) || !label) return;
  try {
    const data = JSON.parse(localStorage.getItem(recentStoresKey) || "[]");
    const rows = (Array.isArray(data) ? data : []).filter((r) => r && r.k !== id && typeof r.n === "string");
    rows.unshift({ k: id, n: label, t: Date.now() });
    localStorage.setItem(recentStoresKey, JSON.stringify(rows.slice(0, 8)));
  } catch {}
}
function pinStoreUrl(id) {
  try {
    const url = new URL(location.href);
    url.searchParams.set("store", id);
    if (pendingProductKey) url.searchParams.set("p", pendingProductKey); else url.searchParams.delete("p");
    history.replaceState(null, "", url);
  } catch {}
}
let storeFallbackUsed = false;
function fallbackToLastStore() {
  const last = readLastStore();
  if (storeFallbackUsed || !last || last === storeId) return false;
  storeFallbackUsed = true; storeId = sanitizeStoreKey(last); pinStoreUrl(last);
  return true;
}

function renderStoreInfo() {
  const st = state.settings || {};
  const name = (typeof st.storeName === "string" && st.storeName.trim()) || "المتجر";
  text($("sp-name"), name);
  if ($("sp-appbar-name")) text($("sp-appbar-name"), name);
  const logo = $("sp-logo"); logo.textContent = ""; logo.style.removeProperty("--sp-logo-url");
  const infoLogoSource = imageSource(st.logoBase64);
  if (infoLogoSource) {
    const i = document.createElement("img"); i.src = infoLogoSource; i.alt = `شعار ${name}`; logo.append(i);
    // The tile behind the logo is the same picture, blurred, so a wide logo is shown whole instead of cropped to its middle.
    logo.style.setProperty("--sp-logo-url", "url(" + JSON.stringify(infoLogoSource) + ")");
    const bi = $("sp-banner-img"); bi.src = infoLogoSource; bi.hidden = false;
  } else logo.textContent = name.charAt(0);
  const cats = state.categories.map((c) => String(c.name || "").trim()).filter(Boolean);
  text($("sp-sub"), cats.length ? cats.slice(0, 4).join(" · ") + (cats.length > 4 ? ` · +${cats.length - 4}` : "") : "");
  $("sp-sub").hidden = !cats.length;
  const stats = $("sp-stats"); stats.textContent = "";
  const chip = (t) => { const s = document.createElement("span"); s.textContent = t; stats.append(s); };
  if (state.totalCount) chip(`${state.totalCount} منتج`);
  else if (!state.partial) chip(`${state.products.length} منتج`);
  if (cats.length) chip(`${cats.length} قسم`);
  const addr = typeof st.address === "string" ? st.address.trim().slice(0, 200) : "";
  if (addr && !/^https?:/i.test(addr)) chip(addr);
  const act = $("sp-actions"); act.textContent = "";
  const btn = (el, label, cls) => { el.className = "sp-btn " + (cls || ""); el.textContent = label; act.append(el); return el; };
  const phone = typeof st.phoneNumber === "string" ? st.phoneNumber.trim() : "";
  if (/^[0-9+\s-]{6,20}$/.test(phone)) { const a = document.createElement("a"); a.href = "tel:" + phone.replace(/[\s-]/g, ""); btn(a, "اتصال", "primary"); }
  // batch 7: the shop's own WhatsApp, so a visitor can ask before ordering
  const wa = whatsappNumber(phone);
  if (wa) {
    const a = document.createElement("a");
    a.href = "https://wa.me/" + wa + "?text=" + encodeURIComponent("مرحباً " + name + "، أريد الاستفسار عن منتجاتكم");
    a.target = "_blank"; a.rel = "noopener noreferrer";
    btn(a, "واتساب", "sp-wa");
    a.insertAdjacentHTML("afterbegin", SOCIAL_ICONS.whatsapp);
  }
  if (/^https:\/\/(www\.google\.com\/maps|maps\.app\.goo\.gl|goo\.gl\/maps|maps\.google\.com)/i.test(addr)) { const a = document.createElement("a"); a.href = addr; a.target = "_blank"; a.rel = "noopener noreferrer"; btn(a, "الموقع على الخريطة"); }
  const share = document.createElement("button"); share.type = "button";
  share.addEventListener("click", async () => {
    const data = { title: name, url: location.href };
    try { if (navigator.share) { await navigator.share(data); return; } await navigator.clipboard.writeText(location.href); share.textContent = "تم نسخ الرابط"; setTimeout(() => { share.textContent = "مشاركة"; }, 1800); } catch (e) { /* cancelled */ }
  });
  btn(share, "مشاركة");
  const social = st.social && typeof st.social === "object" ? st.social : {};
  SOCIAL_PLATFORMS.forEach(([key, label]) => {
    const url = safeSocialUrl(social[key]);
    if (!url) return;
    const a = document.createElement("a"); a.href = url; a.target = "_blank"; a.rel = "noopener noreferrer";
    const el = btn(a, label, "sp-social sp-social-" + key);
    el.insertAdjacentHTML("afterbegin", SOCIAL_ICONS[key]);
  });
  const go = document.createElement("a"); go.href = "#products"; btn(go, orderingBlocked() ? "اتفرج على المنتجات ←" : "ابدأ التسوق ←", "accent");
  const sp = $("sp-search"), hs = $("search-input");
  if (sp && hs && !sp.dataset.bound) {
    sp.dataset.bound = "1";
    sp.addEventListener("input", () => { hs.value = sp.value; hs.dispatchEvent(new Event("input", { bubbles: true })); });
    hs.addEventListener("input", () => { if (sp.value !== hs.value) sp.value = hs.value; });
  }
}

const STORE_STATUS_CONTENT = {
  suspended: {
    title: "المتجر موقوف مؤقتًا",
    message: "أوقفت الإدارة هذا المتجر مؤقتًا. لا يمكن تصفح المنتجات أو إتمام الطلبات أو طلب الإرجاع في الوقت الحالي. يُرجى المحاولة مرة أخرى لاحقًا.",
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"></circle><path d="M9.5 9.2v5.6M14.5 9.2v5.6"></path></svg>'
  },
  notFound: {
    title: "المتجر ده مش موجود",
    message: "الرابط اللي فتحته مش متجر معروف على Sales Express. يمكن اللينك قديم أو فيه حرف غلط — تصفح المتاجر المتاحة واختار متجرك.",
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"></circle><path d="m16.5 16.5 4 4M8.5 11h5"></path></svg>'
  },
  banned: {
    title: "المتجر غير متاح",
    message: "هذا المتجر لم يعد متاحًا على منصة Sales Express. لا يمكن تصفح المنتجات أو إتمام الطلبات أو طلب الإرجاع. إن كنت صاحب المتجر، يُرجى التواصل مع الإدارة.",
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 2.6v5.2c0 4.6-3 7.7-7 9.2-4-1.5-7-4.6-7-9.2V5.6z"></path><path d="M9.3 9.3l5.4 5.4M14.7 9.3l-5.4 5.4"></path></svg>'
  }
};
function showStoreStatusScreen(status, storeName) {
  const content = STORE_STATUS_CONTENT[status]; if (!content) return;
  const screen = $("store-status-screen");
  screen.dataset.status = status;
  $("status-icon").innerHTML = content.icon;
  text($("status-title"), content.title);
  text($("status-message"), content.message);
  const pill = screen.querySelector(".status-store");
  const name = String(storeName || "").trim();
  pill.hidden = !name;
  text($("status-store-name"), name);
  const home = $("status-home");
  if (home) home.hidden = status !== "notFound";
  screen.hidden = false;
  document.body.classList.add("lock-scroll");
  document.title = `${content.title} | Sales Express`;
}
async function loadStore() {
  const hasStoreParam = new URLSearchParams(location.search).has("store");
  // An installed storefront opens without a store parameter: take the customer back to the store they used.
  if (!safeId.test(storeId || "") && new URLSearchParams(location.search).get("source") === "pwa") {
    const last = sanitizeStoreKey(readLastStore()); if (last) storeId = last;
  }
  // A link that names a store must never open a different (remembered) one: a bad link gets the not-found screen.
  if (!safeId.test(storeId || "") && hasStoreParam) { showStoreStatusScreen("notFound"); finishInitialLoading(); return; }
  if (!safeId.test(storeId || "")) {
    $("marketing-view").hidden = false; $("storefront-view").hidden = true;
    $("store-search").hidden = true; $("marketing-nav").hidden = false; $("store-actions").hidden = true;
    document.title = "Sales Express | إدارة مبيعاتك بسهولة";
    $("customer-orders").hidden = true;
    finishInitialLoading();
    return;
  }
  try {
    const marketingView = $("marketing-view"); if (marketingView) marketingView.remove();
    $("storefront-view").hidden = false;
    $("store-search").hidden = false; $("marketing-nav").hidden = true; $("store-actions").hidden = false;
    let dirEntry = null;
    try { dirEntry = await read(`storefrontDirectory/${storeId}`); } catch (e) { dirEntry = null; }
    const storeStatus = dirEntry && typeof dirEntry === "object" ? dirEntry.status : null;
    if (storeStatus === "suspended" || storeStatus === "banned") {
      let statusStoreName = "";
      try { const info = await read(`storefrontPublic/${storeId}/settings`); statusStoreName = info && typeof info.storeName === "string" ? info.storeName.trim() : ""; } catch (e) { statusStoreName = ""; }
      showStoreStatusScreen(storeStatus, statusStoreName);
      finishInitialLoading();
      return;
    }
    const root = `storefrontPublic/${storeId}`;
    const FIRST_PAGE = 48;
    const [settings, categoryData, productData] = await Promise.all([read(`${root}/settings`), read(`${root}/categories`), readProductsFirstPage(`${root}/products`, FIRST_PAGE)]);
    // Read after the store's own nodes, not beside them: these two are optional and must never delay or
    // block the shop from loading. Absent means visible and no offer.
    // Optional nodes: absent means visible and no offer. Normalise here, at the boundary, so nothing
    // downstream can meet a shape it does not expect.
    const asMap = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});
    // Which optional nodes exist. If even this small read fails, ask for both anyway: a store that has an
    // offer must still show it, and one wasted 404 is better than a silently missing discount.
    let nodeKeys = null;
    try { nodeKeys = asMap(await readNodeKeys(root)); } catch (e) { nodeKeys = null; }
    const wanted = (key) => (nodeKeys === null ? true : Object.prototype.hasOwnProperty.call(nodeKeys, key));
    const [offersData, visibilityData] = await Promise.all([
      wanted("offers") ? read(`${root}/offers`).catch(() => null) : null,
      wanted("siteVisibility") ? read(`${root}/siteVisibility`).catch(() => null) : null
    ]);
    state.offers = asMap(offersData);
    state.siteVisibility = asMap(visibilityData);
    // A full first page means there may be more: fetch the rest behind the first paint.
    state.partial = Object.keys(productData || {}).length >= FIRST_PAGE;
    const restPromise = state.partial ? read(`${root}/products`) : null;
    // A store that has products must never tell a customer it does not exist. If its settings node is empty,
    // take the name and logo from its directory entry; address and phone stay empty and are hidden by the page.
    let directoryEntry = null;
    if (!settings || !settings.storeName || !settings.logoBase64) { directoryEntry = dirEntry && typeof dirEntry === "object" ? dirEntry : null; }
    const effectiveSettings = Object.assign({}, settings || {});
    if (directoryEntry && typeof directoryEntry === "object") {
      if (!effectiveSettings.storeName && typeof directoryEntry.name === "string" && directoryEntry.name.trim()) effectiveSettings.storeName = directoryEntry.name.trim();
      if (!effectiveSettings.logoBase64 && typeof directoryEntry.logo === "string" && isMediaPath(directoryEntry.logo)) effectiveSettings.logoBase64 = directoryEntry.logo;
    }
    state.settings = effectiveSettings;
    const redirectTo = typeof settings?.redirectTo === "string" ? settings.redirectTo : "";
    if (redirectTo && redirectTo !== storeId && safeId.test(redirectTo)) {
      const canonicalUrl = new URL(location.href);
      canonicalUrl.searchParams.set("store", redirectTo);
      location.replace(canonicalUrl.toString());
      return;
    }
    // The store does not exist only when it has neither settings nor products.
    if ((!settings || Object.keys(settings).length === 0) && Object.keys(productData || {}).length === 0) {
      const missing = new Error("رابط المتجر غير صالح أو لم يعد متاحًا."); missing.storeMissing = true; throw missing;
    }
    rememberStore(storeId); recordRecentStore(storeId, state.settings.storeName); pinStoreUrl(storeId);
    state.categories = Object.entries(categoryData || {}).map(([key, value]) => ({ key, ...value })).filter((category) => !isTestCategoryName(category.name)).sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0));
    try {
    const listedFirstPage = Object.entries(productData || {}).map(([key, value]) => ({ key, ...value })).filter((item) => item.visible !== false && !(state.siteVisibility[item.key] && state.siteVisibility[item.key].visible === false));
    state.hiddenNoPrice = listedFirstPage.filter((item) => !hasUsablePrice(item)).length;
    state.products = listedFirstPage.filter(hasUsablePrice);
    publishSiteStats();
    } catch (err) { console.error("SE-PRODUCTS-FAIL", err && (err.stack || err.message || err)); throw err; }
    applyOffers();
    try { renderStoreInfo(); } catch (e) { /* info strip is optional */ }
    setBrand(); renderCategories(); renderProducts(); restoreCart(); renderCart();
    try { applyClosed(dirEntry); } catch (e) { /* the closed banner is optional */ }
    injectJsonLd("se-store-schema", {
      "@context": "https://schema.org", "@type": "Store",
      name: state.settings.storeName?.trim() || "متجر العملاء",
      url: `${location.origin}${location.pathname}?store=${encodeURIComponent(storeId)}`,
      telephone: typeof state.settings.phoneNumber === "string" ? state.settings.phoneNumber.trim() : undefined,
      address: typeof state.settings.address === "string" && !/^https?:/i.test(state.settings.address.trim()) ? state.settings.address.trim().slice(0, 200) : undefined
    });
    renderRecent();
    // The count on the shop card comes from a key-only read, so it is the shop's real number during the load
    // instead of a blank space, and never a number that is not true.
    if (state.partial) {
      readProductKeys(`${root}/products`).then((keys) => {
        const n = keys && typeof keys === "object" ? Object.keys(keys).length : 0;
        if (!n) return;
        state.totalCount = n;
        try { renderStoreInfo(); } catch (e) { /* the card keeps working without the count */ }
      }).catch(() => {});
    }
    const openPending = (final) => {
      if (!pendingProductKey) return;
      const product = state.products.find((item) => item.key === pendingProductKey || item.code === pendingProductKey);
      if (!product && !final) return;
      pendingProductKey = "";
      if (product) openProductDetails(product, { keepUrl: true });
      else setProductParam(null);
    };
    openPending(!state.partial);
    // The picture manifest (about 137 KB) only maps old inline images to files. Pictures stored as media/ paths need
    // nothing from it, so the first cards no longer wait for it. If a store still has inline images or an inline logo,
    // redraw once the manifest has arrived so they switch to the lighter files.
    loadMediaManifest().then(() => {
      if (!MEDIA.size) return;
      const inline = (v) => typeof v === "string" && v.startsWith("data:");
      const needs = inline(state.settings.logoBase64) || state.products.some((p) => Array.isArray(p.images) && p.images.some(inline));
      if (!needs) return;
      state.keepShown = productPager ? productPager.shown() : 0;
      try { setBrand(); renderProducts(); renderStoreInfo(); } catch (e) { console.error("SE-PAINT-FAIL", e && (e.stack || e)); }
      state.keepShown = 0;
    });
    if (restPromise) {
      restPromise.then((all) => {
        const listed = Object.entries(all || {}).map(([key, value]) => ({ key, ...value })).filter((item) => item.visible !== false && !(state.siteVisibility[item.key] && state.siteVisibility[item.key].visible === false));
        state.hiddenNoPrice = listed.filter((item) => !hasUsablePrice(item)).length;
        state.products = listed.filter(hasUsablePrice);
        publishSiteStats();
        applyOffers();
        state.partial = false;
        state.keepShown = productPager ? productPager.shown() : 0;
        renderProducts(); state.keepShown = 0;
        try { renderStoreInfo(); } catch (e) { /* info strip is optional */ }
        restoreCart(); renderCart(); renderRecent(); openPending(true);
      }).catch(() => {
        $("notice").hidden = false; text($("notice"), "تعذر تحميل باقي المنتجات. اعمل تحديث للصفحة.");
      });
    }
    try { setupReturns(); } catch (e) { /* returns are optional */ }
    if (state.products.length === 0) { $("notice").hidden = false; text($("notice"), "لا توجد منتجات معروضة حاليًا. عد لاحقًا لاكتشاف الجديد."); }
  } catch (error) {
    if (error.storeMissing) {
      showStoreStatusScreen("notFound");
      finishInitialLoading();
      return;
    }
    $("notice").hidden = false; text($("notice"), `${error.message} قد يحتاج مالك المتجر إلى تفعيل قواعد القراءة العامة لكتالوج العرض فقط.`);
  } finally { document.body.classList.remove("store-loading"); finishInitialLoading(); }
}

$("search-input").addEventListener("input", renderProducts);
if ($("sp-sort")) $("sp-sort").addEventListener("change", renderProducts);
$("cart-open").addEventListener("click", openCart); $("cart-close").addEventListener("click", closeCart); $("cart-overlay").addEventListener("click", closeCart);
$("checkout-open").addEventListener("click", openCheckout); $("checkout-close").addEventListener("click", closeCheckout); $("checkout-overlay").addEventListener("click", closeCheckout);
$("checkout-form").addEventListener("submit", submitCheckout);
$("orders-open").addEventListener("click", () => { renderOrderHistory(); refreshOrderStatuses(); $("customer-orders").hidden = false; $("customer-orders").scrollIntoView({ behavior: "smooth", block: "center" }); });
$("orders-close").addEventListener("click", () => { $("customer-orders").hidden = true; });
$("categories-open").addEventListener("click", () => { const panel = $("category-panel"); panel.hidden = !panel.hidden; $("categories-open").setAttribute("aria-expanded", String(!panel.hidden)); if (!panel.hidden) { $("category-search-input").value = ""; renderCategories(); $("category-search-input").focus(); } });
$("categories-close").addEventListener("click", () => { $("category-panel").hidden = true; $("categories-open").setAttribute("aria-expanded", "false"); });
$("category-search-input").addEventListener("input", renderCategories);
$("store-info-open").addEventListener("click", () => openFrame({ view: "store", store: state.settings }));
$("frame-close").addEventListener("click", closeFrame);
$("frame-overlay").addEventListener("click", (event) => { if (event.target === $("frame-overlay")) closeFrame(); });
window.addEventListener("message", (event) => {
  if (event.origin !== location.origin || event.source !== $("store-frame").contentWindow || !event.data || event.data.source !== "sales-express-frame") return;
  if (event.data.action === "ready" && state.framePayload) $("store-frame").contentWindow.postMessage(frameMessage(), location.origin);
  if (event.data.action === "add-to-cart") addToCart(event.data.code, event.data.quantity);
  if (event.data.action === "share-product") shareProduct(event.data.code);
  if (event.data.action === "ask-product") askAboutProduct(event.data.code);
  if (event.data.action === "open-product") { const product = state.products.find((item) => item.code === event.data.code); if (product) openProductDetails(product); }
  if (event.data.action === "close") closeFrame();
});
document.addEventListener("keydown", (event) => { if (event.key === "Escape") { closeCart(); closeCheckout(); closeFrame(); $("category-panel").hidden = true; } });
loadStore();
if (safeId.test(storeId || "")) { renderOrderHistory(); refreshOrderStatuses(); setupReturns(); }
