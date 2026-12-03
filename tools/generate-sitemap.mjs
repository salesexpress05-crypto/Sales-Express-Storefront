#!/usr/bin/env node
/* Regenerates sitemap.xml from the live storefront data.
   Run from the repository root after any store or product change:  node tools/generate-sitemap.mjs
   Reads only public nodes (the same ones the storefront page reads), writes sitemap.xml and robots.txt. */
import { writeFile } from "node:fs/promises";

const DB = "https://sales-express-be15c-default-rtdb.firebaseio.com";
const SITE = "https://salesexpress05-crypto.github.io/Sales-Express-Storefront/";
const activeStatuses = new Set(["active", "", null, undefined]);

const get = async (path) => {
  const response = await fetch(`${DB}/${path}.json`, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response.json();
};
const esc = (value) => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const day = (value) => {
  if (typeof value !== "string") return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10);
};

const urls = [{ loc: SITE, lastmod: day(new Date().toISOString()), priority: "1.0", changefreq: "weekly" }];
const directory = (await get("storefrontDirectory")) || {};

for (const [storeId, entry] of Object.entries(directory)) {
  if (!/^s_[a-f0-9]{32}$/.test(storeId)) continue;
  if (!activeStatuses.has(entry?.status)) continue;
  const lastmod = day(entry?.updatedAtUtc);
  urls.push({ loc: `${SITE}?store=${encodeURIComponent(storeId)}`, lastmod, priority: "0.8", changefreq: "daily" });

  let products = {};
  try { products = (await get(`storefrontPublic/${storeId}/products`)) || {}; } catch { products = {}; }
  for (const [productKey, product] of Object.entries(products)) {
    if (!product || product.visible === false) continue;
    urls.push({
      loc: `${SITE}?store=${encodeURIComponent(storeId)}&p=${encodeURIComponent(productKey)}`,
      lastmod,
      priority: "0.6",
      changefreq: "weekly"
    });
  }
}

const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((url) => `  <url>
    <loc>${esc(url.loc)}</loc>${url.lastmod ? `\n    <lastmod>${url.lastmod}</lastmod>` : ""}
    <changefreq>${url.changefreq}</changefreq>
    <priority>${url.priority}</priority>
  </url>`).join("\n")}
</urlset>
`;
await writeFile(new URL("../sitemap.xml", import.meta.url), xml, "utf8");
await writeFile(new URL("../robots.txt", import.meta.url), `User-agent: *\nAllow: /\n\nSitemap: ${SITE}sitemap.xml\n`, "utf8");
console.log(`sitemap.xml: ${urls.length} URLs (${urls.length - 1} store/product entries)`);
