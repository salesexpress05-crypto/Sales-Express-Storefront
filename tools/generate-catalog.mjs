#!/usr/bin/env node
/* Builds the machine-readable catalog for the cashier apps.
   Run from the repository root after any store or product change:
     node tools/generate-catalog.mjs [outDir]
   Writes stores-index.json plus one catalog-<storeKey>.json per store.
   Reads only public nodes (the same ones the storefront page reads).
   Images are deliberately NOT embedded: the database stores them inline as base64
   (one product image is ~260 KB), so each product carries hasImage instead and the app
   fetches the picture from the same database node when it actually shows it. */
import { writeFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";

const DB = "https://sales-express-be15c-default-rtdb.firebaseio.com";
const SITE = "https://salesexpress05-crypto.github.io/Sales-Express-Storefront/";
const OUT = process.argv[2] || "dist";
const activeStatuses = new Set(["active", "", null, undefined]);
const now = new Date().toISOString();

const get = async (path) => {
  const response = await fetch(`${DB}/${path}.json`, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response.json();
};
const num = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};
const isImage = (value) => typeof value === "string" && /^data:image\//i.test(value);
const versionOf = (text) => createHash("sha1").update(text).digest("hex").slice(0, 10);

await mkdir(OUT, { recursive: true });
const directory = (await get("storefrontDirectory")) || {};
const index = { v: 1, generatedAt: now, source: "sales-express-storefront", stores: [] };

for (const [storeKey, entry] of Object.entries(directory)) {
  if (!/^s_[a-f0-9]{32}$/.test(storeKey)) continue;
  if (!activeStatuses.has(entry?.status)) continue;

  let raw = {};
  try { raw = (await get(`storefrontPublic/${storeKey}/products`)) || {}; } catch { raw = {}; }

  const products = Object.entries(raw)
    .filter(([, p]) => p && p.visible !== false)
    .map(([productKey, p]) => {
      const sale = num(p.discountPrice);
      const full = num(p.price);
      const discountPercent = sale !== null && full && full > sale ? Math.round((1 - sale / full) * 100) : null;
      return {
        productKey,
        code: p.code ? String(p.code) : null,
        name: p.name ? String(p.name) : null,
        category: p.categoryName ? String(p.categoryName) : null,
        salePrice: sale,
        fullPrice: full,
        discountPercent,
        currency: "EGP",
        qty: num(p.qty),
        hasImage: Array.isArray(p.images) && p.images.some(isImage),
        updatedAt: p.updatedAtUtc ? String(p.updatedAtUtc) : null
      };
    })
    .sort((a, b) => (a.name || "").localeCompare(b.name || "", "ar"));

  const catalog = {
    v: 1,
    generatedAt: now,
    storeKey,
    storeName: entry?.name ? String(entry.name) : null,
    productCount: products.length,
    products
  };
  const fileName = `catalog-${storeKey}.json`;
  const text = JSON.stringify(catalog, null, 2) + "\n";
  await writeFile(`${OUT}/${fileName}`, text, "utf8");

  const logo = entry?.logo;
  index.stores.push({
    storeKey,
    name: entry?.name ? String(entry.name) : null,
    address: entry?.address ? String(entry.address) : null,
    phone: entry?.phone ? String(entry.phone) : null,
    hasLogo: isImage(logo) || /^https:\/\//i.test(String(logo || "")),
    productCount: products.length,
    updatedAt: entry?.updatedAtUtc ? String(entry.updatedAtUtc) : null,
    catalogUrl: `${SITE}catalog/${fileName}?v=${versionOf(text)}`
  });
}

index.stores.sort((a, b) => (a.name || "").localeCompare(b.name || "", "ar"));
await writeFile(`${OUT}/stores-index.json`, JSON.stringify(index, null, 2) + "\n", "utf8");
const total = index.stores.reduce((sum, s) => sum + s.productCount, 0);
console.log(`stores-index.json: ${index.stores.length} stores, ${total} products -> ${OUT}/`);
