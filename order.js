/* صفحة متابعة الطلب. كل حاجة بتتعرض هنا بتيجي من رد المتجر: الحالة، المبلغ، الأصناف، وقت الطلب.
   الصفحة مابتخمّنش مرحلة، ومابتضيفش «في الطريق» ولا «هيوصل النهاردة» ولا أي كلام المتجر ماقالهوش.
   اللي محفوظ على الجهاز هو رقم الطلب والهاتف اللي اتسجل بيه بس، عشان العميل يقدر يفتح الصفحة تاني. */
const S = window.SEOrder;
const state = { orders: [], current: null, busy: false };

const $ = (id) => document.getElementById(id);
function setText(node, value) { if (node) node.textContent = String(value == null ? "" : value); }
function storeLink() { return S.STORE ? `./?store=${encodeURIComponent(S.STORE)}` : "./"; }
function when(iso) { const t = Date.parse(iso || ""); return Number.isFinite(t) ? new Date(t).toLocaleString("ar-EG-u-nu-latn", { dateStyle: "medium", timeStyle: "short" }) : ""; }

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
function show(node) { const host = $("co-state"); host.textContent = ""; host.append(node); }

function statusPill(status) {
  const label = S.statusLabel(status);
  const pill = document.createElement("span");
  pill.className = `co-pill${label.known ? "" : " co-pill-raw"}`;
  pill.textContent = label.text;
  return { pill, label };
}

function orderCard(order, items) {
  const { pill, label } = statusPill(order.status);
  const title = document.createElement("div"); title.className = "co-order-head";
  const h = document.createElement("h2"); h.className = "co-state-title"; h.textContent = `طلبك رقم ${order.orderNumber}`;
  title.append(h, pill);
  const section = document.createElement("section"); section.className = "co-card co-state co-state-order";
  section.append(title);

  if (!label.known && label.raw) {
    const p = document.createElement("p"); p.className = "co-state-line co-raw-note";
    p.textContent = `المتجر كتب الحالة كده: «${label.raw}». الصفحة بتعرضها زي ما هي.`;
    section.append(p);
  }

  if (items && items.length) {
    const list = document.createElement("ul"); list.className = "co-lines co-lines-server";
    for (const item of items) {
      const li = document.createElement("li");
      const name = document.createElement("span"); name.className = "co-line-name";
      const qty = Number(item.quantity);
      name.textContent = `${item.productName || item.name || "صنف"}${Number.isFinite(qty) ? ` × ${qty}` : ""}`;
      const amount = document.createElement("span"); amount.className = "co-line-qty";
      amount.textContent = item.lineTotal != null ? S.money(item.lineTotal) : (item.unitPrice != null ? S.money(item.unitPrice) : "");
      li.append(name, amount); list.append(li);
    }
    section.append(list);
  }

  const total = document.createElement("p"); total.className = "co-state-line co-total-line";
  const totalLabel = document.createElement("strong"); totalLabel.textContent = "الإجمالي من المتجر:";
  total.append(totalLabel);
  total.append(document.createTextNode(order.total != null ? ` ${S.money(order.total)}` : " المتجر مابعتش إجمالي، فمش بنعرض رقم."));
  section.append(total);

  if (order.createdAtUtc) {
    const created = document.createElement("p"); created.className = "co-state-line";
    created.textContent = `اتسجل في: ${when(order.createdAtUtc)}`;
    section.append(created);
  }

  const row = document.createElement("div"); row.className = "co-actions";
  const refresh = document.createElement("button"); refresh.type = "button"; refresh.className = "co-primary";
  refresh.textContent = "حدّث الحالة من المتجر";
  refresh.addEventListener("click", () => load(state.current.orderNumber, true));
  const back = document.createElement("a"); back.className = "co-ghost"; back.href = storeLink(); back.textContent = "رجوع للمتجر";
  row.append(refresh, back); section.append(row);
  return section;
}

function askPhone(orderNumber, message) {
  const body = [message || "اكتب رقم الهاتف اللي الطلب اتسجل بيه، والمتجر بيرد بالحالة الحقيقية للطلب."];
  const section = card("blocked", `طلب رقم ${orderNumber}`, body, []);
  const form = document.createElement("form"); form.className = "co-inline-form";
  const label = document.createElement("label"); label.className = "co-field";
  label.textContent = "رقم الهاتف";
  const input = document.createElement("input"); input.type = "tel"; input.inputMode = "tel"; input.required = true; input.autocomplete = "tel"; input.maxLength = 30;
  label.append(input);
  const button = document.createElement("button"); button.type = "submit"; button.className = "co-primary"; button.textContent = "اعرض حالة الطلب";
  const note = document.createElement("p"); note.className = "co-message";
  form.append(label, button, note);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const phone = String(input.value || "").trim();
    if (phone.replace(/\D/g, "").length < 8) { note.className = "co-message co-message-error"; note.textContent = "اكتب رقم هاتف صحيح."; return; }
    S.updateOrder(orderNumber, { phone });
    load(orderNumber, false, phone);
  });
  section.append(form);
  show(section);
  input.focus();
}

async function load(orderNumber, fromButton, phoneOverride) {
  if (state.busy) return;
  state.busy = true;
  state.current = { orderNumber };
  const saved = state.orders.find((row) => String(row.orderNumber) === String(orderNumber)) || {};
  const phone = String(phoneOverride || saved.phone || "");
  if (!phone) { state.busy = false; return askPhone(orderNumber); }
  show(card("loading", `طلب رقم ${orderNumber}`, ["بنسأل المتجر عن حالة الطلب…"], []));
  const result = await S.fetchOrder(orderNumber, phone);
  state.busy = false;
  if (result.ok) { state.current = result.order; show(orderCard(result.order, result.items)); return; }
  const retry = { label: "جرّب تاني", onClick: () => load(orderNumber, true), primary: true };
  const askAgain = { label: "اكتب رقم الهاتف تاني", onClick: () => askPhone(orderNumber, "الرقم اللي اتكتب مش مطابق للطلب.") };
  const back = { label: "رجوع للمتجر", href: storeLink() };
  if (result.status === 404) return show(card("blocked", `طلب رقم ${orderNumber}`, [result.message], [askAgain, back]));
  show(card("blocked", `طلب رقم ${orderNumber}`, [result.message], [retry, back]));
}

function showSavedList() {
  if (!state.orders.length) {
    return show(card("empty", "مفيش طلبات محفوظة على الجهاز ده",
      ["أول ما تعمل طلب من المتجر، رقم الطلب بيتحفظ هنا وتقدر تتابع حالته في أي وقت."],
      [{ label: "تصفّح المتجر", href: storeLink(), primary: true }]));
  }
  const section = document.createElement("section"); section.className = "co-card co-state";
  const h = document.createElement("h2"); h.className = "co-state-title"; h.textContent = "طلباتك المحفوظة على الجهاز";
  section.append(h);
  const list = document.createElement("ul"); list.className = "co-lines";
  for (const row of state.orders) {
    const li = document.createElement("li");
    const a = document.createElement("a"); a.className = "co-line-name"; a.style.textDecoration = "none";
    a.href = `order.html?store=${encodeURIComponent(S.STORE)}&order=${encodeURIComponent(row.orderNumber)}`;
    a.textContent = `طلب ${row.orderNumber}`;
    const meta = document.createElement("span"); meta.className = "co-line-qty";
    const label = S.statusLabel(row.status);
    const parts = [];
    if (label.raw) parts.push(label.text);
    if (row.total != null) parts.push(S.money(row.total));
    meta.textContent = parts.join(" · ");
    li.append(a, meta); list.append(li);
  }
  section.append(list);
  const note = document.createElement("p"); note.className = "co-note";
  note.textContent = "الحالة اللي بتشوفها هنا هي آخر حالة رجعت من المتجر. افتح الطلب عشان تسأل المتجر عن حالته دلوقتي.";
  section.append(note);
  show(section);
}

async function boot() {
  $("co-back-top").href = storeLink(); $("co-back-bottom").href = storeLink(); $("co-store-link").href = storeLink();
  if (!S.STORE) return show(card("blocked", "رابط المتجر غير صحيح", ["افتح الصفحة دي من المتجر نفسه."], [{ label: "الصفحة الرئيسية", href: "./", primary: true }]));
  state.orders = S.readOrders();
  if (!S.SERVER_BASE) {
    return show(card("blocked", "متابعة الطلب أونلاين لسه مش متاحة",
      ["المتجر لسه مابيوصلش حالة الطلب للصفحة دي. رقم الطلب بيجي من المتجر نفسه، ولو محتاج تعرف حالته كلّم المتجر على رقمه.",
       "لما المتجر يفعّل المتابعة، الصفحة دي هتعرض حالته الحقيقية زي ما هو سجّلها."],
      [{ label: "رجوع للمتجر", href: storeLink(), primary: true }]));
  }
  const wanted = String(new URLSearchParams(location.search).get("order") || "").trim();
  if (!wanted) return showSavedList();
  return load(wanted);
}

document.addEventListener("DOMContentLoaded", boot);
