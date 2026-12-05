const content = document.getElementById("frame-content");
const loading = document.getElementById("frame-loading");
let payloadReceived = false;
let loadingCompleted = false;
function finishFrameLoading() {
  if (loadingCompleted) return;
  loadingCompleted = true;
  loading.classList.add("done");
  window.setTimeout(() => { loading.hidden = true; loading.setAttribute("aria-hidden", "true"); }, 160);
}
function renderFallback() {
  if (payloadReceived) return;
  content.replaceChildren(); content.className = "frame-content frame-fallback";
  const title = element("h1", "frame-fallback-title", "تعذر تحميل المحتوى");
  const detail = element("p", "frame-fallback-copy", "أغلق النافذة ثم أعد فتحها. لا يؤثر ذلك في سلة التسوق أو الطلبات.");
  content.append(title, detail); content.hidden = false; finishFrameLoading();
}
const money = (amount) => `${Number(amount || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م`;
const validImage = (value) => typeof value === "string" && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(value);
/* Pictures may arrive as an inline data URI (unchanged store) or as a media/<hash>.<ext> path
   written by tools/extract-images.mjs. Both shapes render. */
const isMediaPath = (value) => typeof value === "string" && /^media\/[a-z0-9]{8,64}\.(jpe?g|png|webp)$/i.test(value);
const isPicture = (value) => validImage(value) || isMediaPath(value);
/* Mirrors publicDescription in storefront.js: the import metadata segments ("الاسم الأصلي", "الماركة",
   "الباركود") are not shopper copy. The parent page already strips them from the payload; this keeps the
   frame clean if a payload ever arrives another way. */
function publicDescription(value) {
  return String(value || "").split("|").map((part) => part.trim())
    .filter((part) => part && !/الاسم الأصلي|الباركود|الماركة|barcode|original name/i.test(part))
    .join(" · ");
}
function safeVideoUrl(value) { try { const url = new URL(value); return url.protocol === "https:" && /\.(mp4|webm|ogg)$/i.test(url.pathname) ? url.href : ""; } catch { return ""; } }
function send(action, code, quantity) { parent.postMessage({ source: "sales-express-frame", action, code, quantity }, location.origin); }
const SOCIAL_ICONS = {
  instagram: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"></rect><circle cx="12" cy="12" r="4"></circle><path d="M17.5 6.5h.01"></path></svg>',
  facebook: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.5 4.5h-2A3.5 3.5 0 0 0 10 8v2.5H7.5v3H10V21h3v-7.5h2.4l.6-3H13V8a.5.5 0 0 1 .5-.5h2z"></path></svg>',
  whatsapp: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11.6a8 8 0 0 1-11.8 7L4 20l1.4-4A8 8 0 1 1 20 11.6Z"></path><path d="M9 8.5c.6 2.6 2 4 4.5 4.8l1-1.2 2 .9c-.2 1.3-1.3 2.1-2.5 2-3.8-.4-6.6-3.1-7.2-6.8-.2-1.2.7-2.4 2-2.5l.8 2z"></path></svg>',
  x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 4 16 16M20 4 4 20M4 4h5l11 16h-5z"></path></svg>'
};
const SOCIAL_PLATFORMS = [["instagram", "انستجرام"], ["facebook", "فيسبوك"], ["whatsapp", "واتساب"], ["x", "إكس"]];
function safeSocialUrl(value) { try { const url = new URL(String(value || "").trim()); return url.protocol === "https:" ? url.href : ""; } catch { return ""; } }
function element(tag, className, value) { const node = document.createElement(tag); if (className) node.className = className; if (value !== undefined) node.textContent = value; return node; }
function renderStore(store) {
  content.replaceChildren(); content.className = "frame-content store-info-content";
  const hero = element("section", "store-info-hero");
  const mark = element("div", "store-info-mark");
  if (isPicture(store.logoBase64)) { const logo = document.createElement("img"); logo.src = store.logoBase64; logo.alt = "شعار المتجر"; logo.addEventListener("load", () => { if (logo.naturalWidth > logo.naturalHeight * 1.5) mark.classList.add("wide"); }); mark.append(logo); }
  else mark.innerHTML = '<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M12 25h40l-4 29H16zM22 26a10 10 0 0 1 20 0M24 38h16"/></svg>';
  const kicker = element("span", "frame-eyebrow", "معلومات المتجر");
  const title = element("h1", "store-info-title", store.storeName || "متجر العملاء");
  const intro = element("p", "store-info-description", "تواصل مع المتجر للاستفسار عن المنتجات أو تأكيد تفاصيل الطلب والتوصيل.");
  const card = element("div", "store-contact-card");
  const icon = element("span", "contact-icon"); icon.innerHTML = '<svg viewBox="0 0 24 24"><path d="M7 3h10v18H7zM10 6h4M11 18h2"></path></svg>';
  const data = element("div", "contact-copy"); data.append(element("small", "", "هاتف المتجر"));
  const phone = String(store.phoneNumber || "").trim();
  if (phone) { const anchor = element("a", "", phone); anchor.href = `tel:${phone.replace(/[^+\d]/g, "")}`; data.append(anchor); }
  else data.append(element("strong", "", "يرجى التواصل عبر بيانات الطلب"));
  card.append(icon, data); hero.append(mark, kicker, title, intro); content.append(hero, card);
  const address = String(store.address || store.storeAddress || store.branchAddress || "").trim();
  if (address) {
    const addressCard = element("div", "store-contact-card store-address-card");
    const addressIcon = element("span", "contact-icon"); addressIcon.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 21s7-5.2 7-12a7 7 0 1 0-14 0c0 6.8 7 12 7 12Z"></path><circle cx="12" cy="9" r="2.3"></circle></svg>';
    const addressCopy = element("div", "contact-copy"); addressCopy.append(element("small", "", "عنوان المتجر"), element("strong", "address-text", address));
    addressCard.append(addressIcon, addressCopy); content.append(addressCard);
    const maps = element("div", "store-map-links"); const query = encodeURIComponent(address);
    const google = element("a", "", "فتح في Google Maps"); google.href = `https://www.google.com/maps/search/?api=1&query=${query}`; google.target = "_blank"; google.rel = "noopener";
    const apple = element("a", "", "فتح في Apple Maps"); apple.href = `https://maps.apple.com/?q=${query}`; apple.target = "_blank"; apple.rel = "noopener";
    maps.append(google, apple); content.append(maps);
  }
  const social = store.social && typeof store.social === "object" ? store.social : {};
  const socialRow = element("div", "store-social-links");
  SOCIAL_PLATFORMS.forEach(([key, label]) => {
    const url = safeSocialUrl(social[key]);
    if (!url) return;
    const a = element("a", "store-social-btn store-social-" + key);
    a.href = url; a.target = "_blank"; a.rel = "noopener noreferrer";
    a.innerHTML = SOCIAL_ICONS[key];
    a.append(label);
    socialRow.append(a);
  });
  if (socialRow.children.length) content.append(socialRow);
  const foot = element("div", "store-info-note", "الطلبات تُرسل مباشرة إلى المتجر. السعر المعروض لا يشمل التوصيل."); content.append(foot);
}
/** batch 7: full-screen photo view for the product popup. Click the backdrop, the close button or Escape to leave. */
function openZoom(src, alt) {
  const box = element("div", "zoom-overlay");
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-modal", "true");
  const img = document.createElement("img"); img.src = src; img.alt = alt || "صورة المنتج";
  const close = element("button", "zoom-close", "✕"); close.type = "button"; close.setAttribute("aria-label", "إغلاق الصورة");
  const onKey = (e) => { if (e.key === "Escape") done(); };
  function done() { box.remove(); document.removeEventListener("keydown", onKey); }
  close.addEventListener("click", done);
  box.addEventListener("click", (e) => { if (e.target === box) done(); });
  document.addEventListener("keydown", onKey);
  box.append(close, img); document.body.append(box);
}
/* A shop the merchant closed says so on the product page too, before the customer presses anything. */
function closedText(closed) {
  const reason = closed && typeof closed.reason === "string" ? closed.reason.trim().slice(0, 200) : "";
  return reason ? `المتجر مقفول مؤقتًا: ${reason}` : "المتجر مقفول مؤقتًا ومش بيستقبل طلبات دلوقتي.";
}
function renderProduct(product, storeName, related, closed) {
  content.replaceChildren(); content.className = "frame-content product-detail-content";
  const images = Array.isArray(product.images) ? product.images.filter(isPicture) : [];
  const gallery = element("section", "detail-gallery");
  const stage = element("div", "gallery-stage");
  const hero = document.createElement("img"); hero.className = "gallery-main-image"; hero.alt = product.name || "صورة المنتج";
  if (images.length) hero.src = images[0]; else { hero.hidden = true; stage.innerHTML = '<div class="frame-image-placeholder"><svg viewBox="0 0 80 80"><rect x="13" y="18" width="54" height="48" rx="8"/><path d="m18 57 17-18 11 11 8-8 13 16M29 31h.01"/></svg></div>'; }
  stage.append(hero);
  const count = element("span", "gallery-count", `${images.length.toLocaleString("en-US")} صورة`); stage.append(count); gallery.append(stage);
  // batch 7: the photo is small inside the popup - tapping it shows the full frame
  if (images.length) {
    stage.classList.add("gallery-zoomable");
    stage.setAttribute("role", "button");
    stage.setAttribute("tabindex", "0");
    stage.setAttribute("aria-label", "تكبير صورة المنتج");
    const zoom = () => { const src = hero.currentSrc || hero.src; if (src) openZoom(src, product.name || ""); };
    stage.addEventListener("click", zoom);
    stage.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); zoom(); } });
  }
  if (images.length > 1) { const thumbs = element("div", "gallery-thumbnails"); images.forEach((src, index) => { const button = document.createElement("button"); button.type = "button"; button.className = index === 0 ? "gallery-thumb active" : "gallery-thumb"; const img = document.createElement("img"); img.src = src; img.alt = `صورة ${index + 1}`; button.append(img); button.addEventListener("click", () => { hero.src = src; thumbs.querySelectorAll(".gallery-thumb").forEach((item) => item.classList.remove("active")); button.classList.add("active"); }); thumbs.append(button); }); gallery.append(thumbs); }
  const info = element("section", "detail-info");
  const category = element("span", "detail-category", product.categoryName || "منتجات المتجر");
  const title = element("h1", "detail-title", product.name || "منتج");
  // The product code is the barcode. It stays in the data, the cart and the links, but a shopper has no use for
  // a 13-digit number, so it is not shown.
  const priceLine = element("div", "detail-price-line");
  const basePrice = Number(product.discountPrice) > 0 ? Number(product.discountPrice) : Number(product.price || 0);
  const offerPrice = Number(product.offerPrice) > 0 ? Number(product.offerPrice) : 0;
  const shownPrice = offerPrice || basePrice;
  // With an offer the struck price is what the shopper would pay today; without one it is the shop's own
  // full price when the product already carries a discount. Dropping either case hides a real comparison.
  const strikePrice = offerPrice ? basePrice : (Number(product.discountPrice) > 0 ? Number(product.price || 0) : 0);
  priceLine.append(element("strong", "detail-price", money(shownPrice)));
  if (strikePrice > shownPrice) priceLine.append(element("del", "detail-old-price", money(strikePrice)));
  if (offerPrice && product.offerText) priceLine.append(element("p", "detail-offer-text", String(product.offerText)));
  const fullDescription = [product.description, product.notes, product.details, product.specifications].map(publicDescription).filter((value, index, all) => value && all.indexOf(value) === index).join("\n\n");
  // No description, no block: an empty product reads as a name, a photo and a price, not as a shop with nothing in it.
  const description = fullDescription ? element("p", "detail-description", fullDescription) : null;
  const rule = element("div", "detail-divider");
  const store = element("div", "detail-store-line");
  if (isPicture(product.storeLogoBase64)) { const mark = document.createElement("img"); mark.className = "detail-store-logo"; mark.alt = `شعار ${storeName || "المتجر"}`; mark.src = product.storeLogoBase64; mark.addEventListener("error", () => mark.remove()); store.append(mark); }
  else { const mark = element("span", "detail-store-fallback", "م"); mark.setAttribute("aria-hidden", "true"); store.append(mark); }
  store.append(element("span", "", `يباع لدى ${storeName || "المتجر"}`));
  let quantity = 1;
  const stepper = element("div", "detail-stepper");
  const minus = element("button", "detail-step", "−"); minus.type = "button"; minus.setAttribute("aria-label", "تقليل الكمية");
  const qtyLabel = element("span", "detail-count", "1");
  const plus = element("button", "detail-step", "+"); plus.type = "button"; plus.setAttribute("aria-label", "زيادة الكمية");
  const shopClosed = !!(closed && closed.active);
  const paintQty = () => { qtyLabel.textContent = quantity.toLocaleString("en-US"); minus.disabled = shopClosed || quantity <= 1; plus.disabled = shopClosed || quantity >= 99; };
  minus.addEventListener("click", () => { quantity = Math.max(1, quantity - 1); paintQty(); });
  plus.addEventListener("click", () => { quantity = Math.min(99, quantity + 1); paintQty(); });
  paintQty(); stepper.append(element("small", "", "الكمية"), minus, qtyLabel, plus);
  const add = element("button", "detail-add-button", "أضف إلى السلة"); add.type = "button"; add.addEventListener("click", () => send("add-to-cart", product.code, quantity));
  const closedNote = closed && closed.active ? element("p", "detail-closed-note", closedText(closed)) : null;
  if (closed && closed.active) { add.disabled = true; add.textContent = "المتجر مقفول مؤقتًا"; }
  const share = element("button", "detail-share-button", "مشاركة المنتج");
  share.type = "button"; share.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5"></path><path d="M5 13v5.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V13"></path></svg><span>مشاركة المنتج</span>';
  share.addEventListener("click", () => send("share-product", product.code));
  const ask = element("button", "detail-ask-button", "اسأل عن المنتج على واتساب");
  ask.type = "button";
  ask.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11.6a8 8 0 0 1-11.8 7L4 20l1.4-4A8 8 0 1 1 20 11.6Z"></path><path d="M9 8.5c.6 2.6 2 4 4.5 4.8l1-1.2 2 .9c-.2 1.3-1.3 2.1-2.5 2-3.8-.4-6.6-3.1-7.2-6.8-.2-1.2.7-2.4 2-2.5l.8 2z"></path></svg><span>اسأل عن المنتج</span>';
  ask.addEventListener("click", () => send("ask-product", product.code));
  // No description means no description block and no divider: a rule with nothing under it reads like a failed load.
  if (!description) info.classList.add("detail-compact");
  info.append(category, title, priceLine, ...(description ? [description, rule] : []), store);
  const videoUrl = safeVideoUrl(product.videoUrl);
  if (videoUrl) { const videoBlock = element("section", "detail-video-block"); videoBlock.append(element("h2", "", "فيديو المنتج")); const video = document.createElement("video"); video.controls = true; video.playsInline = true; video.preload = "metadata"; video.src = videoUrl; videoBlock.append(video); info.append(videoBlock); }
  info.append(stepper, ...(closedNote ? [closedNote] : []), add, share, ask); content.append(gallery, info);
  if (related.length) {
    const block = element("section", "detail-related");
    block.append(element("h2", "", "منتجات من نفس القسم"));
    const row = element("div", "detail-related-row");
    related.forEach((item) => {
      const card = document.createElement("button"); card.type = "button"; card.className = "detail-related-card";
      card.setAttribute("aria-label", `عرض ${item.name || "المنتج"}`);
      if (item.image) { const img = document.createElement("img"); img.src = item.image; img.alt = ""; img.loading = "lazy"; card.append(img); }
      else { const ph = element("span", "detail-related-ph", (item.name || "?").trim().charAt(0)); card.append(ph); }
      card.append(element("span", "detail-related-name", item.name || ""));
      const relatedBase = Number(item.discountPrice) > 0 ? Number(item.discountPrice) : Number(item.price || 0);
      const relatedOffer = Number(item.offerPrice) > 0 ? Number(item.offerPrice) : 0;
      const relatedLine = element("span", "detail-related-price", money(relatedOffer || relatedBase));
      if (relatedOffer && relatedBase > relatedOffer) { relatedLine.classList.add("has-offer"); relatedLine.append(" ", element("del", "detail-related-old", money(relatedBase))); }
      card.append(relatedLine);
      card.addEventListener("click", () => send("open-product", item.code));
      row.append(card);
    });
    block.append(row); content.append(block);
  }
}
function showPayload(payload) {
  payloadReceived = true;
  if (payload.view === "store") renderStore(payload.store || {});
  else if (payload.view === "product") renderProduct(payload.product || {}, payload.storeName, Array.isArray(payload.related) ? payload.related : [], payload.closed);
  else { payloadReceived = false; renderFallback(); return; }
  content.hidden = false; finishFrameLoading();
}
window.addEventListener("message", (event) => {
  if (event.origin !== location.origin || event.source !== parent || !event.data || event.data.type !== "sales-express-frame") return;
  showPayload(event.data.payload || {});
});
window.addEventListener("load", () => { send("ready"); setTimeout(() => send("ready"), 250); setTimeout(() => send("ready"), 700); });
// Parent messages are retried, but show a clear state instead of an endless spinner if the frame cannot receive one.
window.setTimeout(renderFallback, 3500);
