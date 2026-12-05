/* صفحة الدفع في متجر Sales Express.
   قاعدة الصفحة دي واحدة: المبلغ اللي بيتعرض أو بيتدفع بيجي من المتجر (السيرفر) زي ما هو. الصفحة
   مابتحسبش إجمالي ولا ضريبة ولا توصيل، ومابتعرضش سعر من عندها.
   والطلب بيتبعت بـ product.id من كتالوج المتجر نفسه، مش بالباركود: الباركود مش فريد في قاعدة بيانات
   المتجر، ومنتجين ممكن يشتركوا في نفس الباركود، فالسيرفر اللي يحوّل كود لمنتج لازم يختار واحد بصمت،
   والاختيار الغلط فاتورة غلط. لو أكتر من منتج طلع بنفس الباركود، الصفحة بتسأل العميل يختار.
   الحالات: (1) الدفع مش متاح أصلاً، (2) السلة فيها صنف مش متاح أو ملتبس، (3) الطلب اتسجل والمبلغ من
   السيرفر والدفع بيبدأ، (4) الطلب اتسجل والسيرفر ماعندهوش دفع أونلاين، (5) السيرفر رفض بسبب صنف
   اتغيّر (409) — الصفحة بتعيد قراءة الكتالوج وتقول للعميل إيه اللي اتغيّر، ومابتكررش نفس الطلب. */

const S = window.SEOrder;
const STORE = S.STORE;
const CART_KEY = `sales-express-cart:${STORE}`;

const state = { lines: [], names: new Map(), busy: false, order: null, paymentUrl: "", catalogVersion: "" };

const $ = (id) => document.getElementById(id);
function setText(node, value) { if (node) node.textContent = String(value == null ? "" : value); }
function money(value) { return S.money(value); }

function readCart() {
  try {
    const raw = JSON.parse(localStorage.getItem(CART_KEY) || "{}");
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
    return Object.keys(raw).map((code) => ({ code, quantity: Math.max(0, Math.min(99, Number(raw[code]) || 0)) })).filter((line) => line.quantity > 0);
  } catch { return []; }
}
function saveCartCodes() {
  try {
    const plain = {};
    for (const line of state.lines) plain[line.code] = line.quantity;
    if (Object.keys(plain).length) localStorage.setItem(CART_KEY, JSON.stringify(plain));
    else localStorage.removeItem(CART_KEY);
  } catch { /* التخزين المحلي رفاهية */ }
}

/* أسماء احتياطية من كتالوج المتجر الثابت، عشان العميل يشوف إيه اللي في سلته ولو السيرفر لسه مش موصول. */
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
  } catch { /* مش مشكلة: الأسماء بتيجي من كتالوج السيرفر في الحالة العادية */ }
}

function storeLink() { return STORE ? `./?store=${encodeURIComponent(STORE)}` : "./"; }

/* ---------- الحالات ---------- */

function card(kind, title, bodyLines, actions) {
  const section = document.createElement("section");
  section.className = `co-card co-state co-state-${kind}`;
  const h = document.createElement("h2"); h.className = "co-state-title"; h.textContent = title; section.append(h);
  for (const line of bodyLines) {
    if (line instanceof Element) { section.append(line); continue; }
    const p = document.createElement("p"); p.className = "co-state-line";
    if (line && typeof line === "object" && line.strong) {
      const b = document.createElement("strong"); b.textContent = line.strong; p.append(b);
      if (line.rest) p.append(document.createTextNode(` ${line.rest}`));
    } else p.textContent = String(line);
    section.append(p);
  }
  if (actions && actions.length) {
    const row = document.createElement("div"); row.className = "co-actions";
    for (const action of actions) {
      if (action.onClick) {
        const button = document.createElement("button"); button.type = "button";
        button.className = action.primary ? "co-primary" : "co-ghost"; button.textContent = action.label;
        button.addEventListener("click", action.onClick); row.append(button);
      } else {
        const a = document.createElement("a"); a.className = action.primary ? "co-primary" : "co-ghost";
        a.href = action.href || "#"; a.textContent = action.label; row.append(a);
      }
    }
    section.append(row);
  }
  return section;
}
function showState(node) { const host = $("co-state"); host.textContent = ""; host.append(node); }
function clearState() { $("co-state").textContent = ""; }

function showNotAvailable() {
  $("co-form-card").hidden = true; $("co-cart-card").hidden = false;
  showState(card("blocked", "الدفع أونلاين لسه مش متاح",
    ["المتجر بيستقبل الطلب من صفحة المتجر عادي، والدفع بيتم في المحل أو عند الاستلام. مافيش دفع بالكارت من الصفحة دي لحد ما المتجر يفعّله.",
     "لو حابب تكمّل طلبك دلوقتي، ارجع للمتجر وأرسل الطلب من هناك."],
    [{ label: "رجوع للمتجر", href: storeLink(), primary: true }]));
}
function showEmptyCart() {
  $("co-form-card").hidden = true;
  showState(card("empty", "السلة فاضية", ["مفيش أصناف في السلة، فمفيش حاجة تتدفع."],
    [{ label: "تصفّح المتجر", href: storeLink(), primary: true }]));
}
function showBadLink() {
  $("co-form-card").hidden = true;
  showState(card("blocked", "رابط المتجر غير صحيح", ["الرابط اللي فتحت منه الصفحة دي مش مربوط بمتجر. افتح الصفحة من المتجر نفسه."],
    [{ label: "الصفحة الرئيسية", href: "./", primary: true }]));
}

/* ---------- سلة الصفحة ---------- */

function lineLabel(line) {
  const known = state.names.get(line.code);
  return line.name || (known && known.name) || `صنف ${line.code}`;
}

function renderLines() {
  const cardEl = $("co-cart-card"), list = $("co-lines"), note = $("co-lines-note");
  if (!state.lines.length) { cardEl.hidden = true; return; }
  cardEl.hidden = false;
  list.textContent = "";
  for (const line of state.lines) {
    const li = document.createElement("li");
    li.className = "co-line" + (line.problem ? " co-line-problem" : "");
    const head = document.createElement("div"); head.className = "co-line-head";
    const name = document.createElement("span"); name.className = "co-line-name"; name.textContent = lineLabel(line);
    const qty = document.createElement("span"); qty.className = "co-line-qty"; qty.textContent = `× ${line.quantity}`;
    head.append(name, qty); li.append(head);

    const price = document.createElement("div"); price.className = "co-line-price";
    if (line.price != null && !line.problem) price.textContent = `${money(line.price)} · سعر المتجر`;
    li.append(price);

    if (line.problem === "missing") {
      const note = document.createElement("p"); note.className = "co-line-note";
      note.textContent = "الصنف ده مش متاح في المتجر دلوقتي (اتشال أو اتوقف أو اتخفي من الموقع).";
      const remove = document.createElement("button"); remove.type = "button"; remove.className = "co-ghost co-small";
      remove.textContent = "شيل الصنف من السلة"; remove.addEventListener("click", () => removeLine(line.code));
      li.append(note, remove);
    } else if (line.problem === "ambiguous") {
      const note = document.createElement("p"); note.className = "co-line-note";
      note.textContent = "في أكتر من منتج بنفس الباركود في المتجر. اختار الصنف الصح عشان الطلب يتبعت صح:";
      const select = document.createElement("select"); select.className = "co-select";
      const placeholder = document.createElement("option"); placeholder.value = ""; placeholder.textContent = "اختار الصنف";
      select.append(placeholder);
      for (const candidate of line.candidates) {
        const option = document.createElement("option"); option.value = String(candidate.productId);
        option.textContent = `${candidate.name}${candidate.sku ? ` (${candidate.sku})` : ""}`;
        select.append(option);
      }
      select.addEventListener("change", () => {
        const match = line.candidates.find((candidate) => String(candidate.productId) === select.value);
        if (match) { applyMatch(line, match); renderLines(); renderFormState(); }
      });
      li.append(note, select);
    } else if (line.problem === "error") {
      const note = document.createElement("p"); note.className = "co-line-note";
      note.textContent = line.error || "مش قادرين نسأل المتجر عن الصنف ده.";
      const retry = document.createElement("button"); retry.type = "button"; retry.className = "co-ghost co-small";
      retry.textContent = "جرّب تاني"; retry.addEventListener("click", () => resolveLine(line));
      li.append(note, retry);
    }
    list.append(li);
  }
  const total = state.lines.reduce((sum, line) => sum + line.quantity, 0);
  setText($("co-cart-count"), `${state.lines.length} صنف · ${total} قطعة`);
  const unresolved = state.lines.filter((line) => !line.productId).length;
  setText(note, unresolved
    ? "في أصناف لسه محتاجة تتحدد في المتجر قبل ما الطلب يتبعت."
    : "الأسعار دي من كتالوج المتجر. الإجمالي اللي هتدفعه هو اللي المتجر هيرجّعه بعد تسجيل الطلب.");
}

function removeLine(code) {
  state.lines = state.lines.filter((line) => line.code !== code);
  saveCartCodes();
  if (!state.lines.length) return showEmptyCart();
  renderLines(); renderFormState();
}

function applyMatch(line, match) {
  line.productId = match.productId;
  line.name = match.name;
  line.price = match.price;
  line.problem = null;
  line.candidates = [];
}

async function resolveLine(line) {
  line.problem = "pending";
  const result = await S.catalogSearch(line.code);
  if (!result.ok) { line.problem = "error"; line.error = result.message; return; }
  if (result.version) state.catalogVersion = result.version;
  if (!result.matches.length) { line.problem = "missing"; line.productId = null; line.price = null; return; }
  if (result.matches.length === 1) { applyMatch(line, result.matches[0]); return; }
  line.problem = "ambiguous"; line.candidates = result.matches; line.productId = null; line.price = null;
}

async function resolveAll() {
  await Promise.all(state.lines.map((line) => resolveLine(line)));
  renderLines(); renderFormState();
}

function canSubmit() { return !state.busy && state.lines.length > 0 && state.lines.every((line) => line.productId); }

function renderFormState() {
  const button = $("co-submit");
  if (!button) return;
  const ready = canSubmit();
  button.disabled = !ready;
  const blocked = state.lines.some((line) => !line.productId);
  const message = $("co-form-message");
  if (blocked && !state.busy) {
    message.className = "co-message co-message-warn";
    message.textContent = "لسه في صنف محتاج يتحدد أو يتشال قبل ما نكمل.";
  } else if (!state.busy && message.className.indexOf("co-message-warn") >= 0) {
    message.className = "co-message"; message.textContent = "";
  }
}


/* ---------- المتجر المقفول ----------
   التاجر بيقفل متجره من الكاشير (storefrontDirectory/<store>: closed + closedReason + closedAtUtc). المقفول
   هو closed === true بالظبط؛ غياب الحقل أو false معناه شغال، عشان المتاجر القديمة اللي ماعندهاش الحقل تفضل
   شغالة زي ما هي. حالة الإدارة (suspended / banned) بتغلب، لأنها «إحنا قفلناه» مش «هو قفله».
   الصفحة بتسأل قبل ما تفتح الفورم وبتسأل تاني قبل ما تبعت، لأن متجر ممكن يقفل والعميل بيكتب عنوانه. */
function sinceText(iso) {
  const stamp = Date.parse(iso || "");
  return Number.isFinite(stamp) ? new Date(stamp).toLocaleString("ar-EG-u-nu-latn", { dateStyle: "medium", timeStyle: "short" }) : "";
}

function blockedCard(info, note) {
  const lines = [];
  let title = "المتجر مقفول مؤقتًا";
  if (info.admin === "suspended") { title = "المتجر موقوف مؤقتًا"; lines.push("المتجر موقوف من الإدارة، ومش بيستقبل طلبات دلوقتي."); }
  else if (info.admin === "banned") { title = "المتجر غير متاح"; lines.push("المتجر ده مش متاح على المنصة دلوقتي، فمش بنقدر ناخد طلب."); }
  else {
    lines.push(info.reason || "المتجر مش بيستقبل طلبات دلوقتي. جرّب تاني بعد شوية.");
    const when = sinceText(info.since);
    if (when) lines.push(`مقفول من ${when}.`);
  }
  if (note) lines.push(note);
  return card("blocked", title, lines, [{ label: "رجوع للمتجر", href: storeLink(), primary: true }]);
}

/* بيرجع true لو الصفحة اتقفلت على العميل (مقفول أو مش قادرين نتأكد). */
async function closedGate(note) {
  const info = await S.closedState();
  if (!info.ok) {
    /* قراءة فاشلة مش معناها إن المتجر مقفول. الكلام هنا لازم يقول اللي حصل بالظبط: معرفناش نقرا
       الحالة، فماخدناش الطلب ومفيش فلوس اتخصمت — مش «المتجر مقفول»، عشان العميل مايظنش إن التاجر قفله. */
    $("co-form-card").hidden = true;
    showState(card("blocked", "مش قادرين نقرا حالة المتجر",
      [note ? `${note}` : "مفيش طلب اتسجل ومفيش أي مبلغ اتخصم.",
       "حالة المتجر مش معروفة دلوقتي، فمش بناخد طلب قبل ما نتأكد إنه شغال.",
       "جرّب تاني بعد شوية، ولو المشكلة فضلت كلّم المتجر على رقمه."],
      [{ label: "جرّب تاني", onClick: () => location.reload(), primary: true }, { label: "رجوع للمتجر", href: storeLink() }]));
    return true;
  }
  if (info.admin === "suspended" || info.admin === "banned" || info.closed) {
    $("co-form-card").hidden = true;
    showState(blockedCard(info, note));
    return true;
  }
  return false;
}

/* ---------- الطلب ---------- */

async function submitOrder(form) {
  const payload = {
    branchCode: S.BRANCH_CODE,
    customerName: String(form.get("customerName") || "").trim(),
    phone: String(form.get("phone") || "").trim(),
    address: String(form.get("address") || "").trim(),
    notes: String(form.get("notes") || "").trim(),
    items: state.lines.map((line) => ({ productId: line.productId, quantity: line.quantity }))
  };
  const result = await S.request("/api/v1/public/orders", { method: "POST", body: JSON.stringify(payload) });
  if (result.ok && result.body) {
    const answer = S.readAnswer(result.body);
    if (!answer.order.orderNumber) return { ok: false, message: "المتجر مارجّعش رقم طلب، فالطلب مااتسجلش." };
    return { ok: true, order: answer.order, items: answer.items };
  }
  const body = result.body;
  const message = body && (body.error || body.message) ? String(body.error || body.message) : "";
  if (result.status === 409) return { ok: false, conflict: true, message: message || "أحد الأصناف اتغيّر في المتجر." };
  return { ok: false, message: message || (result.network === "timeout" ? "المتجر ماردش في الوقت المتوقع. جرّب تاني." : result.network === "offline" ? "مش قادرين نوصل للمتجر دلوقتي. اتأكد من النت وجرّب تاني." : `المتجر رفض الطلب (${result.status}).`) };
}

/* 409: منتج اتشال أو اتوقف أو اتخفي بين ما الصفحة فتحت وما الطلب اتبعت. بنعيد قراءة الكتالوج، بنقول
   للعميل إيه اللي اتغيّر بالاسم، وبنرجّعه للسلة. مفيش إعادة إرسال تلقائية لنفس الطلب. */
async function handleConflict(serverMessage) {
  const before = new Map(state.lines.map((line) => [line.code, { productId: line.productId, name: lineLabel(line) }]));
  await resolveAll();
  const changed = [];
  for (const line of state.lines) {
    const previous = before.get(line.code) || {};
    if (!line.productId) changed.push({ name: previous.name || line.code, why: "مش متاح دلوقتي" });
    else if (String(previous.productId) !== String(line.productId) || (line.name && previous.name && line.name !== previous.name)) {
      changed.push({ name: previous.name || line.code, why: `بقى «${lineLabel(line)}» بسعر ${line.price != null ? money(line.price) : "من المتجر"}` });
    }
  }
  const body = [serverMessage || "أحد الأصناف لم يعُد متاحًا."];
  if (changed.length) body.push("الأصناف اللي اتغيّرت: " + changed.map((row) => `${row.name} — ${row.why}`).join(" · "));
  else body.push("الكتالوج اتغيّر في المتجر. راجع السلة قبل ما تبعت تاني.");
  $("co-form-card").hidden = false;
  showState(card("blocked", "الطلب مااتسجلش لأن صنف اتغيّر",
    body.concat(["راجع السلة تحت، وابعت الطلب تاني لما يبقى كله صح."]),
    [{ label: "راجع السلة", onClick: () => { clearState(); window.scrollTo({ top: 0, behavior: "smooth" }); }, primary: true }]));
}

function renderOrder(order, items) {
  const body = [];
  if (items && items.length) {
    const list = document.createElement("ul"); list.className = "co-lines co-lines-server";
    for (const item of items) {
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
  return card("order", `تم تسجيل الطلب رقم ${order.orderNumber}`, body, []);
}

function trackLink(orderNumber) {
  const a = document.createElement("a");
  a.className = "co-ghost";
  a.href = `order.html?store=${encodeURIComponent(STORE)}&order=${encodeURIComponent(orderNumber)}`;
  a.textContent = "تابع طلبك";
  return a;
}

async function startPayment(order) {
  const path = `/api/v1/public/orders/${encodeURIComponent(order.orderNumber)}/payment`;
  const result = await S.request(path, { method: "POST", body: JSON.stringify({ phone: state.phone, method: "card" }) });
  const body = result.body || {};
  const payUrl = body.paymentUrl || body.redirectUrl || body.checkoutUrl || body.url;
  const summary = renderOrder(order, state.orderItems || []);
  const row = document.createElement("div"); row.className = "co-actions"; row.append(trackLink(order.orderNumber));
  summary.append(row);

  if (result.ok && typeof payUrl === "string" && /^https?:\/\//i.test(payUrl)) {
    state.paymentUrl = payUrl;
    const line = document.createElement("p"); line.className = "co-state-line";
    line.textContent = "جاري تحويلك لصفحة الدفع الآمنة…";
    const go = document.createElement("a"); go.className = "co-primary"; go.href = payUrl; go.textContent = "اذهب لصفحة الدفع";
    const goRow = document.createElement("div"); goRow.className = "co-actions"; goRow.append(go);
    summary.append(line, goRow);
    showState(summary);
    setTimeout(() => { if (state.paymentUrl) location.assign(state.paymentUrl); }, 2500);
    return;
  }

  /* السيرفر ماعندهوش دفع أونلاين (404/405/501) أو مالوش رد: الطلب نفسه اتسجل، والمبلغ فوق هو مبلغ
     المتجر. الصفحة بتقول الحقيقة: الدفع أونلاين مش متاح، والدفع في المحل. */
  const note = document.createElement("p"); note.className = "co-state-line";
  if (result.network) note.textContent = "سيرفر المتجر مش متاح دلوقتي، فمقدرناش نبدأ الدفع. طلبك اتسجل، وتقدر تدفع في المحل.";
  else note.textContent = "الدفع أونلاين لسه مش متاح. طلبك اتسجل في المتجر، وتدفع في المحل أو عند الاستلام.";
  summary.append(note);
  summary.classList.add("co-state-blocked");
  showState(summary);
}

function showFormError(message) {
  const node = $("co-form-message");
  node.className = "co-message co-message-error";
  setText(node, message);
}

async function onSubmit(event) {
  event.preventDefault();
  if (!canSubmit()) { renderFormState(); return; }
  const form = $("co-form"), data = new FormData(form);
  const customerName = String(data.get("customerName") || "").trim();
  const phone = String(data.get("phone") || "").trim();
  const address = String(data.get("address") || "").trim();
  if (customerName.length < 3) return showFormError("اكتب الاسم الكامل.");
  if (phone.replace(/\D/g, "").length < 8) return showFormError("اكتب رقم هاتف صحيح للتواصل.");
  if (address.length < 8) return showFormError("اكتب العنوان بالتفصيل.");

  /* The shop can close while the customer types: ask again here, so a closed shop never takes an order. */
  if (await closedGate("الطلب ماتسجلش، ومفيش أي مبلغ اتخصم.")) { state.busy = false; return; }

  state.busy = true; state.phone = phone;
  const button = $("co-submit"); const original = button.textContent;
  button.disabled = true; button.innerHTML = '<span class="co-spinner"></span> جارٍ تسجيل الطلب';
  setText($("co-form-message"), "");
  const result = await submitOrder(data);
  state.busy = false; button.textContent = original;
  if (!result.ok) {
    if (result.conflict) { renderFormState(); return handleConflict(result.message); }
    renderFormState(); return showFormError(result.message);
  }
  state.order = result.order; state.orderItems = result.items;
  S.saveOrder({ orderNumber: result.order.orderNumber, phone, total: result.order.total, status: result.order.status, createdAtUtc: result.order.createdAtUtc });
  $("co-form-card").hidden = true;
  await startPayment(result.order);
}

async function boot() {
  $("co-back-top").href = storeLink(); $("co-back-bottom").href = storeLink(); $("co-store-link").href = storeLink();
  if (!STORE) return showBadLink();
  state.lines = readCart().map((line) => ({ ...line, productId: null, name: "", price: null, problem: "pending", candidates: [] }));
  if (!state.lines.length) return showEmptyCart();
  await loadNames();
  /* السلة بتتعرض في كل الحالات، حتى لما الطلب يتوقف: العميل لازم يشوف إيه اللي كان هيطلبه. */
  renderLines();
  if (!S.SERVER_BASE) return showNotAvailable();
  if (await closedGate()) return;
  $("co-form-card").hidden = false;
  $("co-form").addEventListener("submit", onSubmit);
  renderFormState();
  await resolveAll();
}

document.addEventListener("DOMContentLoaded", boot);
