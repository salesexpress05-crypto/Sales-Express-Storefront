#!/usr/bin/env node
/* Builds the machine-readable catalog for the cashier apps.
   Run from the repository root after any store or product change:
     node tools/generate-catalog.mjs [outDir]
   Writes stores-index.json plus one catalog-<storeKey>.json per store.
   A store listed in tools/server-owned-stores.json is published by the cashier server, so this
   script never writes or reads its catalog file; the store stays in stores-index.json with the
   entry built from the server's file when it exists in catalog/ (count, updatedAt, ?v= hash); productCount null when it does not.
   Reads only public nodes (the same ones the storefront page reads).
   Images are NOT embedded in this file. The database stores them inline as base64
   (one product image is ~260 KB), so a cashier app that read the database node just to
   show a picture pulled the whole node. tools/extract-images.mjs now writes every picture
   to media/<hash>.<ext> and lists it in media/manifest.json; when that manifest is present
   each product carries imageUrl and each store logoUrl pointing straight at the file, and
   hasImage stays for compatibility. A picture that is not in the manifest leaves imageUrl
   null, exactly as before. */
import { writeFile, mkdir, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";

const DB = process.env.STOREFRONT_DB || "https://sales-express-be15c-default-rtdb.firebaseio.com";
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
/* A picture that the migration already moved out of the database is stored as a media/
   path in the record. It is just as much a picture as an inline one, and a cashier that
   was told hasImage false for those products would show them with no picture at all. */
const isMediaPath = (value) => typeof value === "string" && /^media\/[a-f0-9]{16}\.(jpe?g|png|webp)$/i.test(value);
const isPicture = (value) => isImage(value) || isMediaPath(value);
const versionOf = (text) => createHash("sha1").update(text).digest("hex").slice(0, 10);

/* media/manifest.json is keyed by the length of the data URI plus its first 40 base64
   characters. Same rule as mediaKeyOf() in the page, so a picture the page can resolve
   is the same picture the catalog can resolve. */
const mediaKeyOf = (value) => { const comma = value.indexOf(","); return `${value.length}:${value.slice(comma + 1, comma + 41)}`; };
let MEDIA = {};
try {
  const manifest = JSON.parse(await readFile("media/manifest.json", "utf8"));
  MEDIA = manifest && manifest.images ? manifest.images : {};
} catch { MEDIA = {}; }
const mediaUrl = (value) => {
  if (isMediaPath(value)) return `${SITE}${value}`;
  if (typeof value !== "string" || !/^data:image\//i.test(value)) return null;
  const entry = MEDIA[mediaKeyOf(value)];
  const path = entry && (typeof entry === "string" ? entry : entry.path);
  return path ? `${SITE}${path}` : null;
};

/* One explicit list decides which stores the server owns; there is no timestamp comparison.
   A missing file means no store is owned. A file that exists but cannot be read stops the run,
   because guessing "none" here would let this script overwrite a server-published catalog. */
let SERVER_OWNED = new Set();
let ownedText = null;
try { ownedText = await readFile("tools/server-owned-stores.json", "utf8"); }
catch (error) { if (error && error.code !== "ENOENT") throw error; }
if (ownedText !== null) {
  const owned = JSON.parse(ownedText);
  if (!owned || !Array.isArray(owned.stores)) throw new Error("tools/server-owned-stores.json: \"stores\" must be an array");
  for (const key of owned.stores) {
    if (!/^s_[a-f0-9]{32}$/.test(String(key))) throw new Error(`tools/server-owned-stores.json: bad store key ${key}`);
  }
  SERVER_OWNED = new Set(owned.stores.map(String));
}

await mkdir(OUT, { recursive: true });
const directory = (await get("storefrontDirectory")) || {};
const index = { v: 1, generatedAt: now, source: "sales-express-storefront", stores: [] };

for (const [storeKey, entry] of Object.entries(directory)) {
  if (!/^s_[a-f0-9]{32}$/.test(storeKey)) continue;
  if (!activeStatuses.has(entry?.status)) continue;

  if (SERVER_OWNED.has(storeKey)) {
    const owner = directory[storeKey] || {};
    const ownerLogo = owner.logo;
    index.stores.push({
      storeKey,
      name: owner.name ? String(owner.name) : null,
      address: owner.address ? String(owner.address) : null,
      phone: owner.phone ? String(owner.phone) : null,
      hasLogo: isPicture(ownerLogo) || /^https:\/\//i.test(String(ownerLogo || "")),
      logoUrl: mediaUrl(ownerLogo) || (/^https:\/\//i.test(String(ownerLogo || "")) ? String(ownerLogo) : null),
      productCount: null,
      updatedAt: owner.updatedAtUtc ? String(owner.updatedAtUtc) : null,
      catalogUrl: `${SITE}catalog/catalog-${storeKey}.json`,
      publishedBy: "server"
    });
    /* The server wrote this file and this script only reads it, so the index stays accurate with
       one writer: the count, the freshness and the ?v= cache-buster all come from the file itself.
       No file yet means null, which is the honest answer. */
    const ownedFile = `catalog/catalog-${storeKey}.json`;
    try {
      const ownedText = await readFile(ownedFile, "utf8");
      const ownedCatalog = JSON.parse(ownedText);
      const entryOut = index.stores[index.stores.length - 1];
      entryOut.productCount = Array.isArray(ownedCatalog.products) ? ownedCatalog.products.length : num(ownedCatalog.productCount);
      entryOut.updatedAt = ownedCatalog.generatedAt ? String(ownedCatalog.generatedAt) : entryOut.updatedAt;
      entryOut.catalogUrl = `${SITE}catalog/catalog-${storeKey}.json?v=${versionOf(ownedText)}`;
    } catch (error) {
      if (!error || error.code !== "ENOENT") console.log(`warning: ${ownedFile} could not be read (${error && error.message}); index entry left without a count`);
    }
    console.log(`skipped ${storeKey}: published by the server`);
    continue;
  }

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
        hasImage: Array.isArray(p.images) && p.images.some(isPicture),
        imageUrl: Array.isArray(p.images) ? p.images.map(mediaUrl).find(Boolean) || null : null,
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
    hasLogo: isPicture(logo) || /^https:\/\//i.test(String(logo || "")),
    logoUrl: mediaUrl(logo) || (/^https:\/\//i.test(String(logo || "")) ? String(logo) : null),
    productCount: products.length,
    updatedAt: entry?.updatedAtUtc ? String(entry.updatedAtUtc) : null,
    catalogUrl: `${SITE}catalog/${fileName}?v=${versionOf(text)}`
  });
}

index.stores.sort((a, b) => (a.name || "").localeCompare(b.name || "", "ar"));
await writeFile(`${OUT}/stores-index.json`, JSON.stringify(index, null, 2) + "\n", "utf8");
const total = index.stores.reduce((sum, s) => sum + s.productCount, 0);
console.log(`stores-index.json: ${index.stores.length} stores, ${total} products -> ${OUT}/`);
