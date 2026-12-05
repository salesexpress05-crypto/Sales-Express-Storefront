# نشر الموقع (storefront) — خطوات جاهزة

الموقع بيتنشر من فرع `main` على GitHub Pages. يعني «النشر» = دمج فرع `storefront-offers` في `main`
و دفعه. مافيش سكربت بناء ولا خطوة يدوية تانية.

## الحالة وقت كتابة الملف

- الفرع `storefront-offers` متقدم على `main`. العدد بيتغيّر مع كل كوميت، فخُده من
  `git rev-list --count main..storefront-offers` وقت النشر.
- `main` فيه 4 كوميتات توثيق (README عربي + صور من المتجر الحقيقي) مش موجودة على الفرع.
- الدمج **نظيف بدون تعارض** — اتجرب فعلاً في worktree مؤقت من غير أي دفع، وملفات `main`
  (`README.md` و`docs/screenshots/*`) بتفضل موجودة بعد الدمج.

## الخطوات

```bash
cd <repo>
git fetch origin
git checkout main
git pull --ff-only origin main
git merge --no-ff storefront-offers -m "Storefront: checkout, order tracking, closed store, directory"
git push origin main
```

GitHub Pages بينشر لوحده في دقيقة–دقيقتين. مافيش أمر بناء.

## التحقق بعد النشر (بالترتيب، من المتصفح)

1. `https://salesexpress05-crypto.github.io/Sales-Express-Storefront/` بتفتح، وقسم «تصفّح المتاجر»
   بيعرض المتاجر الحقيقية (دلوقتي متجر واحد: Mazaj Store) وبطاقته فيها عدد المنتجات والأقسام.
2. صفحة المتجر `?store=s_2b53eaf5319a45f5b48ed646b8864ef6` بتفتح بمنتجاتها، والسلة بتشتغل.
3. أزرار التحميل بتعرض الإصدارات من الـ Worker: ويندوز «الإصدار ١.٧.٣.٠ · ٤٣.٦ ميجا»،
   أندرويد «الإصدار ٠.١٨.٤٩ · ٦.٦ ميجا». لو ظهرت من غير إصدار، الـ Worker مش رادّ.
4. `checkout.html?store=...` و`order.html?store=...` بيرجعوا 200، ومش متوصلين من أي لينك في الموقع
   (مقصود: صفحة الدفع بتقول «الدفع أونلاين لسه مش متاح» لحد ما بوابة الدفع تتنشر).
5. في الـ DevTools → Application → Service Workers: النسخة بقت `se-static-v15`.
6. علامة القفل لسه نايمة: المتجر مفتوح، فمفيش شريط «المتجر مقفول مؤقتًا».
7. شعار الهيدر كامل مش مقطوع: الشعار قاعد جوه المربع المستدير، على سطح المكتب وعلى الموبايل.

## علامات الكاش المرفوعة (مشان التغيير يوصل للمتصفحات)

| الملف | العلامة |
| --- | --- |
| `styles.css` | `?v=20261206a` |
| `home.css` | `?v=20261205h` |
| `storefront.js` | `?v=20261206a` |
| `stores.js` | `?v=20261205l` |
| `order-api-config.js` | no marker: read fresh. Empty `SE_ORDER_API_BASE` means the site refuses online orders and the Firebase path stands |
| `checkout.css` | `?v=20261205c` |
| `checkout.js` | `?v=20261205d` |
| `order-store.js` | `?v=20261205c` |

`service-worker.js` غيّر محتواه، فالمتصفح بيسحب النسخة الجديدة لوحده في أول زيارة، واسم الكاش اتغير
لـ`se-static-v15` فالكاش القديم بيتشال.

## التراجع

النشر كله كوميت واحد على `main`، فالرجوع خطوة واحدة:

```bash
git revert -m 1 <merge-sha>
git push origin main
```

أو إرجاع `main` للكوميت اللي قبله ودفعه بالقوة لو الدمج نفسه هو المشكلة. الصفحات بترجع في دقيقة.

## اللي مش جزء من النشر

- `payment-config.js` فاضية (`serverBase: ""`)، فصفحة الدفع بتقول إن الدفع أونلاين مش متاح. تشغيلها
  بيحتاج عنوان السيرفر + بوابة دفع، وده مش في النشر ده.
- مافيش أي كتابة على Firebase في النشر: كل التغييرات ملفات موقع بس.

## Verifying what the live site is actually serving

Never say "deployed" because a push succeeded. GitHub Pages serves the deployed tree, which is not the
same claim. Before saying the site is a given commit, prove it:

1. Fetch each asset the page loads from the live URL: `index.html`, `styles.css`, `home.css`,
   `storefront.js`, `stores.js`, `manifest.webmanifest`.
2. Hash each one and compare with `git show origin/main:<file> | sha256sum`. Byte-identical means the
   live tree is that commit for that file.
3. A file that hashes the same as another missing file is not a match: GitHub Pages answers 404 with the
   same HTML page for every missing path, so two "identical" hashes on files that should differ means
   both are 404. Check the status code too.
4. Only then say the live site is at that commit.

Two lanes reported a deploy tonight without this check; whether their claims held was unknown.
