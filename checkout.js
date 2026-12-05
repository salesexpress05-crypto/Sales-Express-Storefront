/* صفحة الدفع في متجر Sales Express.
   قاعدة الصفحة دي واحدة: المبلغ اللي بيتعرض أو بيتدفع بيجي من المتجر (السيرفر) زي ما هو. الصفحة
   مابتحسبش إجمالي ولا ضريبة ولا توصيل، ومابتعرضش سعر من عندها. لو السيرفر مارجّعش مبلغ، الصفحة
   مابتقولش رقم؛ ولو السيرفر ماعندهوش دفع أونلاين، الصفحة بتقول كده صريح بدل ما توهم العميل.
   الحالات الأربعة: (1) الدفع مش متاح أصلاً، (2) الطلب اتسجل والمبلغ من السيرفر والدفع بيبدأ،
   (3) الطلب اتسجل والسيرفر ماعندهوش دفع أونلاين، (4) خطأ من السيرفر أو الشبكة. */

const STORE = (() => { const v = String(new URLSearchParams(location.search).get("store") || "").trim(); return /^[A-Za-z0-9_-]{1,64}$/.test(v) ? v : ""; })();
const CART_KEY = `sales-express-cart:${STORE}`;
const CONFIG = window.SE_PAYMENT_CONFIG || {};
const SERVER_BASE = String(CONFIG.serverBase || "").trim().replace(/\/+$/, "");
const BRANCH_CODE = String(CONFIG.branchCode || "").trim();
const ORDER_TIMEOUT_MS = 20000;

const state = { lines: [], names: new Map(), busy: false, order: null, paymentUrl: "" };

const $ = (id) => document.getElementById(id);
function setText(node, value) { if (node) node.textContent = String(value == null ? "" : value); }
/* تنسيق رقم جاي من السيرفر. مش حساب: مفيش جمع ولا ضرب ولا نسبة في الصفحة دي. */
function money(value) { const n = Number(value); return Number.isFinite(n) ? `${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م` : ""; }

function readCart() {
  try {
    const raw = JSON.parse(localStorage.getItem(CART_KEY) || "{}");
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
    return Object.keys(raw).map((code) => ({ code, quantity: Math.max(0, Math.min(99, Number(raw[code]) || 0)) })).filter((line) => line.quantity > 0);
  } catch { return []; }
}

async function loadNames() {
  if (!STORE) return;
  try {
    const response = await fetch(`catalog/catalog-${STORE}.json`, { cache: "default", headers: { Accept: "application/json" } });
    if (!response.ok) return;
    const data = await response.json();
    const products = Array.isArray(data && data.products) ? data.products : [];
    for (const product of products) {
      if (!product || typeof product !== "object") continue;
      if (product.code) state.names.set(String(product.code), { name: String(product.name || ""), productKey: String(product.productKey || "") });
    }
  } catch { /* أسماء الأصناف رفاهية: لو ماجتش بنعرض الكود، والطلب نفسه مايتأثرش */ }
}

function storeLink() { return STORE ? `./?store=${encodeURIComponent(STORE)}` : "./"; }

function renderLines() {
  const card = $("co-cart-card"), list = $("co-lines"), note = $("co-lines-note");
  if (!state.lines.length) { card.hidden = true; return; }
  card.hidden = false;
  list.textContent = "";
  let named = 0;
  for (const line of state.lines) {
    const known = state.names.get(line.code);
    if (known && known.name) named += 1;
    const item = document.createElement("li");
    const name = document.createElement("span"); name.className = "co-line-name";
    name.textContent = known && known.name ? known.name : `صنف ${line.code}`;
    const qty = document.createElement("span"); qty.className = "co-line-qty"; qty.textContent = `× ${line.quantity}`;
    item.append(name, qty); list.append(item);
  }
  const total = state.lines.reduce((sum, line) => sum + line.quantity, 0);
  setText($("co-cart-count"), `${state.lines.length} صنف · ${total} قطعة`);
  setText(note, named === state.lines.length
    ? "المبلغ النهائي والأسعار بيجوا من المتجر بعد ما يتراجع الطلب."
    : "بعض الأصناف ظاهرة بكودها لأن أسماءها مش متاحة في الصفحة دي. المبلغ النهائي بيجي من المتجر.");
}

function card(kind, title, bodyLines, actions) {
  const section = document.createElement("section");
  section.className = `co-card co-state co-state-${kind}`;
  const h = document.createElement("h2"); h.className = "co-state-title"; h.textContent = title; section.append(h);
  for (const line of bodyLines) {
    if (line instanceof Element) { section.append(line); continue; }
    const p = document.createElement("p"); p.className = "co-state-line";
    if (line && typeof line === "object" && line.strong) { const b = document.createElement("strong"); b.textContent = line.strong; p.append(b); if (line.rest) p.append(document.createTextNode(` ${line.rest}`)); }
    else p.textContent = String(line);
    section.append(p);
  }
  if (actions && actions.length) {
    const row = document.createElement("div"); row.className = "co-actions";
    for (const action of actions) {
      const a = document.createElement("a"); a.className = action.primary ? "co-primary" : "co-ghost";
      a.href = action.href || "#"; a.textContent = action.label; row.append(a);
    }
    section.append(row);
  }
  return section;
}

function clearState() { $("co-state").textContent = ""; }
function showState(node) { clearState(); $("co-state").append(node); }

function showNotAvailable() {
  $("co-form-card").hidden = true;
  showState(card("blocked", "الدفع أونلاين لسه مش متاح",
    ["المتجر بيستقبل الطلب من صفحة المتجر عادي، والدفع بيتم في المحل أو عند الاستلام. مافيش دفع بالكارت من الصفحة دي لحد ما المتجر يفعّله.",
     "لو حابب تكمّل طلبك دلوقتي، ارجع للمتجر وأرسل الطلب من هناك."],
    [{ label: "رجوع للمتجر", href: storeLink(), primary: true }]));
}

function showEmptyCart() {
  $("co-form-card").hidden = true;
  showState(card("empty", "السلة فاضية",
    ["مفيش أصناف في السلة، فمفيش حاجة تتدفع."],
    [{ label: "تصفّح المتجر", href: storeLink(), primary: true }]));
}

function showBadLink() {
  $("co-form-card").hidden = true;
  showState(card("blocked", "رابط المتجر غير صحيح",
    ["الرابط اللي فتحت منه الصفحة دي مش مربوط بمتجر. افتح الصفحة من المتجر نفسه."],
    [{ label: "الصفحة الرئيسية", href: "./", primary: true }]));
}

function readOrderAnswer(body) {
  const order = (body && typeof body === "object" && body.order && typeof body.order === "object") ? body.order : (body && typeof body === "object" ? body : {});
  const items = Array.isArray(body && body.items) ? body.items : (Array.isArray(order.items) ? order.items : []);
  const total = order.total != null ? order.total : (body && body.total);
  const orderNumber = order.orderNumber || (body && body.orderNumber) || "";
  return { orderNumber: String(orderNumber || ""), total, items };
}

async function createOrder(form) {
  const payload = {
    branchCode: BRANCH_CODE,
    customerName: String(form.get("customerName") || "").trim(),
    phone: String(form.get("phone") || "").trim(),
    address: String(form.get("address") || "").trim(),
    notes: String(form.get("notes") || "").trim(),
    items: state.lines.map((line) => {
      const known = state.names.get(line.code);
      const item = { code: line.code, quantity: line.quantity };
      if (known && known.productKey) item.productKey = known.productKey;
      return item;
    })
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ORDER_TIMEOUT_MS);
  try {
    const response = await fetch(`${SERVER_BASE}/api/v1/public/orders`, {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload), cache: "no-store", signal: controller.signal
    });
    const text = await response.text();
    let body = null; try { body = text ? JSON.parse(text) : null; } catch { body = null; }
    if (!response.ok) {
      const reason = body && (body.error || body.message) ? String(body.error || body.message) : "";
      return { ok: false, message: reason || `المتجر رفض الطلب (${response.status}).` };
    }
    if (!body) return { ok: false, message: "المتجر رد برد غير مفهوم، فالطلب مااتسجلش." };
    const answer = readOrderAnswer(body);
    if (!answer.orderNumber) return { ok: false, message: "المتجر مارجّعش رقم طلب، فالطلب مااتسجلش." };
    return { ok: true, order: answer };
  } catch (error) {
    return { ok: false, message: error && error.name === "AbortError" ? "المتجر ماردش في الوقت المتوقع. جرّب تاني." : "مش قادرين نوصل للمتجر دلوقتي. اتأكد من النت وجرّب تاني." };
  } finally { clearTimeout(timer); }
}

function renderOrder(order) {
  const body = [];
  if (order.items.length) {
    const list = document.createElement("ul"); list.className = "co-lines co-lines-server";
    for (const item of order.items) {
      const li = document.createElement("li");
      const name = document.createElement("span"); name.className = "co-line-name";
      const qty = Number(item.quantity);
      name.textContent = `${item.productName || item.name || "صنف"}${Number.isFinite(qty) ? ` × ${qty}` : ""}`;
      const amount = document.createElement("span"); amount.className = "co-line-qty";
      amount.textContent = item.lineTotal != null ? money(item.lineTotal) : (item.unitPrice != null ? money(item.unitPrice) : "");
      li.append(name, amount); list.append(li);
    }
    body.push(list);
  }
  body.push({ strong: "الإجمالي من المتجر:", rest: order.total != null ? money(order.total) : "المتجر مارجّعش إجمالي، فمش بنعرض رقم." });
  const node = card("order", `تم تسجيل الطلب رقم ${order.orderNumber}`, body, []);
  return node;
}

async function startPayment(order, node) {
  const url = `${SERVER_BASE}/api/v1/public/orders/${encodeURIComponent(order.orderNumber)}/payment`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ORDER_TIMEOUT_MS);
  let response = null, body = null, failed = "";
  try {
    response = await fetch(url, {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ phone: state.phone, method: "card" }), cache: "no-store", signal: controller.signal
    });
    const text = await response.text();
    try { body = text ? JSON.parse(text) : null; } catch { body = null; }
  } catch (error) {
    failed = error && error.name === "AbortError" ? "سيرفر المتجر ماردش في الوقت المتوقع." : "مش قادرين نوصل لسيرفر المتجر دلوقتي.";
  } finally { clearTimeout(timer); }

  const payUrl = body && (body.paymentUrl || body.redirectUrl || body.checkoutUrl || body.url);
  const summary = renderOrder(order);
  if (response && response.ok && typeof payUrl === "string" && /^https?:\/\//i.test(payUrl)) {
    state.paymentUrl = payUrl;
    const line = document.createElement("p"); line.className = "co-state-line";
    line.textContent = "جاري تحويلك لصفحة الدفع الآمنة…";
    const go = document.createElement("a"); go.className = "co-primary"; go.href = payUrl; go.textContent = "اذهب لصفحة الدفع";
    const row = document.createElement("div"); row.className = "co-actions"; row.append(go);
    summary.append(line, row);
    showState(summary);
    setTimeout(() => { if (state.paymentUrl) location.assign(state.paymentUrl); }, 2500);
    return;
  }

  /* السيرفر ماعندهوش دفع أونلاين (404/405/501) أو رفض: الطلب نفسه اتسجل، والمبلغ اللي فوق هو مبلغ
     المتجر. الصفحة بتقول الحقيقة: الدفع أونلاين مش متاح، والدفع في المحل. */
  const absent = !response || response.status === 404 || response.status === 405 || response.status === 501 || !response.ok;
  const note = document.createElement("p"); note.className = "co-state-line";
  if (failed) note.textContent = `${failed} الطلب اتسجل عند المتجر، وتقدر تدفع في المحل.`;
  else if (absent) note.textContent = "الدفع أونلاين لسه مش متاح. طلبك اتسجل في المتجر، وتدفع في المحل أو عند الاستلام.";
  else note.textContent = "الدفع أونلاين لسه مش متاح. طلبك اتسجل في المتجر، وتدفع في المحل أو عند الاستلام.";
  const actions = document.createElement("div"); actions.className = "co-actions";
  const back = document.createElement("a"); back.className = "co-primary"; back.href = storeLink(); back.textContent = "رجوع للمتجر";
  actions.append(back);
  summary.append(note, actions);
  summary.classList.add("co-state-blocked");
  showState(summary);
}

function showFormError(message) { const node = $("co-form-message"); node.className = "co-message co-message-error"; setText(node, message); }

async function onSubmit(event) {
  event.preventDefault();
  if (state.busy) return;
  const form = $("co-form"), message = $("co-form-message");
  const data = new FormData(form);
  const customerName = String(data.get("customerName") || "").trim();
  const phone = String(data.get("phone") || "").trim();
  const address = String(data.get("address") || "").trim();
  if (customerName.length < 3) return showFormError("اكتب الاسم الكامل.");
  if (phone.replace(/\D/g, "").length < 8) return showFormError("اكتب رقم هاتف صحيح للتواصل.");
  if (address.length < 8) return showFormError("اكتب العنوان بالتفصيل.");
  state.busy = true; state.phone = phone;
  const button = $("co-submit"); const original = button.textContent;
  button.disabled = true; button.innerHTML = '<span class="co-spinner"></span> جارٍ تسجيل الطلب';
  message.className = "co-message"; setText(message, "");
  const result = await createOrder(data);
  button.disabled = false; button.textContent = original; state.busy = false;
  if (!result.ok) { showFormError(result.message); return; }
  state.order = result.order;
  $("co-form-card").hidden = true;
  await startPayment(result.order);
}

async function boot() {
  $("co-back-top").href = storeLink(); $("co-back-bottom").href = storeLink(); $("co-store-link").href = storeLink();
  if (!STORE) return showBadLink();
  state.lines = readCart();
  if (!state.lines.length) return showEmptyCart();
  await loadNames();
  renderLines();
  if (!SERVER_BASE) return showNotAvailable();
  $("co-form-card").hidden = false;
  $("co-form").addEventListener("submit", onSubmit);
  const nameField = document.querySelector('#co-form input[name="customerName"]');
  if (nameField) nameField.focus();
}

document.addEventListener("DOMContentLoaded", boot);
