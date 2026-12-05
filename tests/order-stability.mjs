#!/usr/bin/env node
/* Order-stability harness for the cross-store product search (stores.js runPSearch).
 *
 * The search asks every shop for its catalogue a few at a time and appends each group's answer as it lands.
 * The one thing that must never happen is the list reshuffling under the customer's finger, so this test does
 * not read the code: it serves 40 seeded shops, runs the same query three times with the per-shop response
 * delay deliberately inverted between runs (so the groups physically arrive in different orders), and compares
 * the rendered DOM order of shop names and product names across the three runs.
 *
 * Run:  node tests/order-stability.mjs
 * Needs: puppeteer-core and a Chrome/Chromium binary (PUPPETEER_EXECUTABLE_PATH, or google-chrome on PATH).
 * Exits 0 when all three runs render the same list in the same order, 1 when they differ.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = process.env.PUPPETEER_EXECUTABLE_PATH || '/usr/bin/google-chrome';
const SHOPS = 40;
const PRODUCTS = 40;

const stores = {};
for (let i = 0; i < SHOPS; i++) {
  const key = 's_' + (i + 1).toString(16).padStart(32, '0');
  stores[key] = { name: 'متجر ' + (i + 1), logo: '', updatedAtUtc: new Date(Date.now() - i * 86400000).toISOString() };
}
const keys = Object.keys(stores).sort();
const catalogue = keys.map((_, idx) => {
  const out = {};
  for (let i = 0; i < PRODUCTS; i++) {
    out['p' + i] = { code: 'C' + idx + '_' + i, name: (idx % 2 === 0 ? 'بيبسي ' : 'كوكاكولا ') + i, price: 10 + i, categoryName: 'مشروبات', visible: true, images: [], description: '' };
  }
  return JSON.stringify(out);
});

function directoryPage(url) {
  const u = new URL(url);
  const limit = +u.searchParams.get('limitToFirst') || 24;
  const startAt = u.searchParams.get('startAt');
  const from = startAt ? JSON.parse(startAt) : '';
  const out = {};
  keys.filter((k) => k >= from).slice(0, limit).forEach((k) => { out[k] = stores[k]; });
  return JSON.stringify(out);
}

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html';
  const file = path.join(ROOT, rel);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}/`;

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });

async function run(label, delayFor) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const url = req.url();
    const headers = { 'access-control-allow-origin': '*' };
    if (url.includes('storefrontDirectory.json')) return req.respond({ status: 200, contentType: 'application/json', headers, body: directoryPage(url) });
    if (url.includes('/storefrontPublic/')) {
      const rest = url.split('/storefrontPublic/')[1].split('?')[0];
      const key = rest.split('/')[0];
      const leaf = rest.split('/').slice(1).join('/');
      const idx = keys.indexOf(key);
      const isCatalogue = leaf.startsWith('products.json') && !url.includes('shallow');
      const body = isCatalogue ? catalogue[idx] : leaf === 'categories.json' ? JSON.stringify({ c0: { name: 'مشروبات' } }) : 'null';
      return setTimeout(() => req.respond({ status: 200, contentType: 'application/json', headers, body }), isCatalogue ? delayFor(idx) : 5);
    }
    req.continue();
  });
  await page.goto(base + '#stores', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelectorAll('#stores-grid a.store-card').length >= 24, { timeout: 20000 });
  await page.evaluate(() => document.getElementById('stores-more').click());
  await new Promise((r) => setTimeout(r, 1200));
  await page.evaluate(() => { const input = document.getElementById('stores-search'); input.value = 'بيبسي'; input.dispatchEvent(new Event('input', { bubbles: true })); });
  await new Promise((r) => setTimeout(r, 400));
  await page.evaluate(() => document.querySelector('.stores-psearch-btn').click());
  await page.waitForFunction(() => { const head = document.querySelector('.stores-psearch-head'); const status = document.querySelector('.stores-psearch-status'); return head && !status; }, { timeout: 120000 });
  const out = await page.evaluate(() => ({
    shops: [...document.querySelectorAll('.stores-psearch-store .stores-psearch-name')].map((n) => n.textContent.trim()),
    products: [...document.querySelectorAll('.stores-psearch-prod .psr-name')].map((n) => n.textContent.trim()),
    head: (document.querySelector('.stores-psearch-head') || {}).textContent || ''
  }));
  await page.close();
  console.log(`${label}: ${out.shops.length} shops, first ${out.shops.slice(0, 3).join(' / ')}`);
  return out;
}

const slowEarly = await run('groups arriving slowest first', (i) => 400 - i * 5);
const slowLate = await run('groups arriving fastest first', (i) => 20 + i * 8);
const steady = await run('steady latency             ', () => 120);

const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const orderOk = same(slowEarly.shops, slowLate.shops) && same(slowEarly.shops, steady.shops);
const productsOk = same(slowEarly.products, slowLate.products) && same(slowEarly.products, steady.products);
const headOk = slowEarly.head === slowLate.head && slowEarly.head === steady.head;

await browser.close();
server.close();

console.log(`order identical across arrival orders: ${orderOk}`);
console.log(`products identical across arrival orders: ${productsOk}`);
console.log(`result line identical: ${headOk}`);
if (!orderOk || !productsOk || !headOk) { console.error('FAIL: the rendered list depends on arrival order'); process.exit(1); }
console.log('PASS');
