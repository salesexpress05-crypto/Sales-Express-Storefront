/* الجزء المشترك بين صفحة الدفع وصفحة متابعة الطلب: إعدادات السيرفر، تنسيق المبلغ، قراءة كتالوج
   المتجر من السيرفر، حفظ الطلبات اللي السيرفر رجّعها، وقراءة حالة الطلب.
   قاعدة واحدة: أي رقم أو حالة بتتعرض للعميل بتيجي من رد السيرفر زي ما هي. مفيش حساب ولا تخمين. */
(function () {
  const CONFIG = window.SE_PAYMENT_CONFIG || {};
  const SERVER_BASE = String(CONFIG.serverBase || "").trim().replace(/\/+$/, "");
  const BRANCH_CODE = String(CONFIG.branchCode || "").trim();
  const TIMEOUT_MS = 20000;

  const storeParam = String(new URLSearchParams(location.search).get("store") || "").trim();
  const STORE = /^[A-Za-z0-9_-]{1,64}$/.test(storeParam) ? storeParam : "";
  const ordersKey = () => `sales-express-server-orders:${STORE}`;

  /* تنسيق رقم جاي من السيرفر: مفيش جمع ولا ضرب ولا نسبة. */
  function money(value) {
    const n = Number(value);
    return Number.isFinite(n) ? `${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م` : "";
  }

  const STATUS = { new: "طلب جديد", confirmed: "اتأكد", preparing: "بيتجهز", ready: "جاهز", delivered: "اتسلّم", cancelled: "ملغى" };
  /* الحالات المعروفة بس اللي بتتترجم. أي حالة تانية بتتعرض زي ما السيرفر كتبها، لأن الصفحة مش من
     حقها تترجم حالة ماتعرفهاش لحالة أحسن منها. */
  function statusLabel(status) {
    const raw = String(status == null ? "" : status).trim();
    if (!raw) return { text: "المتجر مابعتش حالة", known: false, raw: "" };
    const known = STATUS[raw.toLowerCase()];
    return { text: known || raw, known: !!known, raw };
  }

  function readOrders() {
    try {
      const data = JSON.parse(localStorage.getItem(ordersKey()) || "[]");
      return Array.isArray(data) ? data.filter((row) => row && typeof row === "object" && row.orderNumber) : [];
    } catch { return []; }
  }
  function saveOrder(order) {
    if (!order || !order.orderNumber) return;
    const rows = readOrders().filter((row) => String(row.orderNumber) !== String(order.orderNumber));
    rows.unshift({
      orderNumber: String(order.orderNumber), phone: String(order.phone || ""), total: order.total,
      status: order.status || "", createdAtUtc: order.createdAtUtc || "", savedAtUtc: new Date().toISOString()
    });
    try { localStorage.setItem(ordersKey(), JSON.stringify(rows.slice(0, 20))); } catch { /* التخزين المحلي رفاهية */ }
  }
  function updateOrder(orderNumber, patch) {
    const rows = readOrders();
    const row = rows.find((r) => String(r.orderNumber) === String(orderNumber));
    if (!row) return;
    Object.assign(row, patch || {});
    try { localStorage.setItem(ordersKey(), JSON.stringify(rows)); } catch { /* */ }
  }
  function forgetOrders() { try { localStorage.removeItem(ordersKey()); } catch { /* */ } }

  function readAnswer(body) {
    const order = (body && typeof body === "object" && body.order && typeof body.order === "object") ? body.order : (body && typeof body === "object" ? body : {});
    const items = Array.isArray(body && body.items) ? body.items : (Array.isArray(order.items) ? order.items : []);
    return { order, items };
  }

  async function request(path, options) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetch(`${SERVER_BASE}${path}`, Object.assign({
        cache: "no-store", signal: controller.signal,
        headers: { "Content-Type": "application/json", Accept: "application/json" }
      }, options || {}));
      const text = await response.text();
      let body = null; try { body = text ? JSON.parse(text) : null; } catch { body = null; }
      return { ok: response.ok, status: response.status, body };
    } catch (error) {
      return { ok: false, status: 0, body: null, network: error && error.name === "AbortError" ? "timeout" : "offline" };
    } finally { clearTimeout(timer); }
  }

  function networkMessage(result) {
    if (result.network === "timeout") return "المتجر ماردش في الوقت المتوقع.";
    if (result.network === "offline") return "مش قادرين نوصل للمتجر دلوقتي. اتأكد من النت وجرّب تاني.";
    return "";
  }

  /* البحث في كتالوج المتجر بالباركود.
     مهم: الباركود مش فريد في قاعدة بيانات المتجر (مفيش فهرس فريد عليه، ومنتجين ممكن يشتركوا في نفس
     الباركود)، والطلب بيتبعت بـ product.id بالظبط عشان كده. لو البحث رجّع أكتر من منتج بنفس الباركود،
     الصفحة بتسأل العميل يختار، ومابتختارش هي. */
  async function catalogSearch(barcode) {
    const query = `/api/v1/public/catalog?q=${encodeURIComponent(barcode)}${BRANCH_CODE ? `&branch=${encodeURIComponent(BRANCH_CODE)}` : ""}`;
    const result = await request(query, { method: "GET" });
    if (!result.ok || !result.body) {
      return { ok: false, status: result.status, message: networkMessage(result) || (result.body && (result.body.error || result.body.message)) || `المتجر رفض قراءة الكتالوج (${result.status}).` };
    }
    const products = Array.isArray(result.body.products) ? result.body.products : [];
    const matches = products.filter((row) => row && row.product && String(row.product.barcode || "") === String(barcode));
    return {
      ok: true,
      matches: matches.map((row) => ({
        productId: row.product.id,
        name: String(row.product.name || ""),
        barcode: String(row.product.barcode || ""),
        sku: String(row.product.sku || ""),
        price: row.price,
        quantity: row.quantity
      })),
      /* السيرفر لسه بيضيف بصمة نسخة الكتالوج. أول ما تنزل، المقارنة بينها وبين اللي اتقرا وقت الفتح
         بتقول للصفحة إن السلة قديمة قبل ما العميل يبعت. */
      version: result.body.version || result.body.catalogVersion || ""
    };
  }


  /* حالة المتجر كما كتبها التاجر في الكاشير: storefrontDirectory/<store>.
     المقفول هو closed === true بالظبط؛ غياب الحقل أو false معناه شغال. حالة الإدارة (status) بتغلب،
     لأنها «إحنا قفلناه» مش «هو قفله»، والعميل بيقرا الاتنين بشكل مختلف. */
  async function closedState() {
    const db = String(window.firebaseDatabaseUrl || "").replace(/\/$/, "");
    if (!db || !STORE) return { ok: false, message: "مقدرناش نعرف حالة المتجر." };
    try {
      const response = await fetch(`${db}/storefrontDirectory/${STORE}.json`, { headers: { Accept: "application/json" }, cache: "no-store" });
      if (!response.ok) return { ok: false, message: `مقدرناش نقرا حالة المتجر (${response.status}).` };
      const entry = await response.json();
      const admin = entry && typeof entry === "object" ? String(entry.status || "") : "";
      const closed = !!(entry && typeof entry === "object" && entry.closed === true);
      return {
        ok: true,
        admin,
        closed,
        reason: closed && typeof entry.closedReason === "string" ? entry.closedReason.trim().slice(0, 200) : "",
        since: closed && typeof entry.closedAtUtc === "string" ? entry.closedAtUtc.trim().slice(0, 40) : ""
      };
    } catch (error) {
      return { ok: false, message: "مش قادرين نعرف حالة المتجر دلوقتي. اتأكد من النت وجرّب تاني." };
    }
  }

  /* قراءة حالة طلب واحدة: الرقم + نفس رقم الهاتف اللي الطلب اتسجل بيه. */
  async function fetchOrder(orderNumber, phone) {
    const path = `/api/v1/public/orders/${encodeURIComponent(orderNumber)}?phone=${encodeURIComponent(phone)}`;
    const result = await request(path, { method: "GET" });
    if (result.ok && result.body) {
      const answer = readAnswer(result.body);
      updateOrder(orderNumber, { status: answer.order.status || "", total: answer.order.total, checkedAtUtc: new Date().toISOString() });
      return { ok: true, order: answer.order, items: answer.items };
    }
    const message = result.body && (result.body.error || result.body.message) ? String(result.body.error || result.body.message) : "";
    return { ok: false, status: result.status, message: message || networkMessage(result) || `المتجر رفض القراءة (${result.status}).` };
  }

  window.SEOrder = {
    STORE, SERVER_BASE, BRANCH_CODE, money, statusLabel, readOrders, saveOrder, updateOrder, forgetOrders,
    fetchOrder, catalogSearch, closedState, request, readAnswer
  };
})();
