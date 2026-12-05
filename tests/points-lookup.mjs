#!/usr/bin/env node
/* Checkout points lookup harness.
 *
 * The checkout line shows the customer his shop balance without ever letting one browser ask
 * about another customer's points. The rule under test: the phone is compared only with the
 * orders this browser itself placed, and the balance is read from that order's own status node.
 * Three answers must stay distinct: a number, a zero that means "you have none", and an
 * honest "غير معروف" with no number at all.
 *
 * This does not read the code. It serves the real storefront, answers Firebase from a stub,
 * types into the real phone field and reads the rendered line, and it records every URL the
 * page asks for so a phone-to-points lookup, or a read of somebody else's order, would show up.
 *
 * Run:   PUPPETEER_CORE=<path to puppeteer-core> node tests/points-lookup.mjs
 * Needs: puppeteer-core and a Chrome/Chromium binary (PUPPETEER_EXECUTABLE_PATH, or google-chrome).
 * Exits 0 when every case matches, 1 otherwise.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const puppeteer = require(process.env.PUPPETEER_CORE || 'puppeteer-core');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = process.env.PUPPETEER_EXECUTABLE_PATH || '/usr/bin/google-chrome';
const STORE = 's_' + '7f'.repeat(16);
const FIREBASE_HOST = 'sales-express-be15c-default-rtdb.firebaseio.com';
const OWN_ORDER = '-OwnOrder000000001';
const OTHER_ORDER = '-OtherCustomer0002';
const OWN_PHONE = '01012345678';
const STRANGER_PHONE = '01099999999';

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html';
  const file = path.join(ROOT, rel);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}/index.html?store=${STORE}`;

/* The stub database. Only the two order nodes exist: the browser's own and another customer's. */
function nodeFor(pathname) {
  if (pathname === `storefrontOrderStatus/${STORE}/${OWN_ORDER}`) return globalThis.ownNode;
  if (pathname === `storefrontOrderStatus/${STORE}/${OTHER_ORDER}`) return { status: 'Delivered', pointsBalance: 999 };
  if (pathname === `storefrontDirectory/${STORE}`) return null;
  if (pathname === `storefrontPublic/${STORE}/settings`) return { storeName: 'متجر الاختبار', phoneNumber: '', address: '' };
  if (pathname === `storefrontPublic/${STORE}/categories`) return null;
  if (pathname.startsWith(`storefrontPublic/${STORE}/products`)) return {};
  return null;
}

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
let failures = 0;
const seen = [];
const allSeen = [];
function check(name, ok, detail) {
  if (ok) console.log(`PASS  ${name}`);
  else { failures += 1; console.log(`FAIL  ${name}${detail ? '  ->  ' + detail : ''}`); }
}

async function openCase({ history, ownNode }) {
  globalThis.ownNode = ownNode;
  seen.length = 0;
  const page = await browser.newPage();
  await page.evaluateOnNewDocument((store, rows) => {
    try { localStorage.setItem(`sales-express-orders:${store}`, JSON.stringify(rows)); } catch {}
  }, STORE, history);
  await page.setRequestInterception(true);
  page.on('request', async (request) => {
    const url = request.url();
    if (!url.includes(FIREBASE_HOST)) return request.continue();
    seen.push(url); allSeen.push(url);
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,PUT,PATCH,OPTIONS' };
    if (request.method() === 'OPTIONS') return request.respond({ status: 204, headers: cors, body: '' });
    const pathname = decodeURIComponent(new URL(url).pathname.replace(/^\/+/, '').replace(/\.json$/, ''));
    return request.respond({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(nodeFor(pathname)) });
  });
  await page.goto(base, { waitUntil: 'networkidle2' });
  await page.evaluate(() => { if (typeof window.openCheckout === 'function') window.openCheckout(); });
  return page;
}

async function typePhone(page, phone) {
  const before = seen.length;
  await page.evaluate((value) => {
    const form = document.getElementById('checkout-form');
    const field = form.elements.phone;
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }, phone);
  await page.waitForFunction(() => {
    const line = document.getElementById('checkout-points');
    return line && !line.hidden && line.textContent.trim().length > 0;
  }, { timeout: 6000 });
  const line = await page.evaluate(() => {
    const el = document.getElementById('checkout-points');
    return { text: el.textContent.trim(), unknown: el.classList.contains('is-unknown'), hidden: el.hidden };
  });
  // Only the requests the typed phone caused, not the order polling that ran when the page loaded.
  line.reads = seen.slice(before).filter((u) => u.includes('storefrontOrderStatus'));
  return line;
}

const ownHistory = [{ id: OWN_ORDER, phone: OWN_PHONE, status: 'Delivered', createdAtUtc: new Date().toISOString(), itemCount: 1, total: 50, items: [] }];

/* 1. The balance the shop published on this browser's own order. */
{
  const page = await openCase({ history: ownHistory, ownNode: { status: 'Delivered', pointsBalance: 120 } });
  const line = await typePhone(page, OWN_PHONE);
  check('own order shows the published balance', /120/.test(line.text) && !line.unknown && !line.hidden, line.text);
  check('the balance comes from the browser own order node', line.reads.length >= 1 && line.reads.every((u) => u.includes(OWN_ORDER)), line.reads.join(' | '));
  await page.close();
}

/* 2. Zero is a real answer and must not look like "we do not know". */
let zeroText = '';
let unknownText = '';
{
  const page = await openCase({ history: ownHistory, ownNode: { status: 'Delivered', pointsBalance: 0 } });
  const line = await typePhone(page, OWN_PHONE);
  zeroText = line.text;
  check('a published zero is shown as a number', /0/.test(line.text) && !line.unknown, line.text);
  await page.close();
}

/* 3. The node exists but carries no balance: honest empty, no number. */
{
  const page = await openCase({ history: ownHistory, ownNode: { status: 'Delivered' } });
  const line = await typePhone(page, OWN_PHONE);
  unknownText = line.text;
  check('a node with no balance answers unknown, with no digit', line.unknown && !/[0-9]/.test(line.text), line.text);
  await page.close();
}

/* 4. A phone this browser never ordered with: unknown, and no order node is read at all. */
{
  const page = await openCase({ history: ownHistory, ownNode: { status: 'Delivered', pointsBalance: 120 } });
  const line = await typePhone(page, STRANGER_PHONE);
  check('a phone that never ordered here answers unknown, with no digit', line.unknown && !/[0-9]/.test(line.text), line.text);
  check('a phone that never ordered here triggers no order read', line.reads.length === 0, line.reads.join(' | '));
  check('zero and unknown are different sentences', zeroText !== '' && unknownText !== '' && zeroText !== unknownText, `${zeroText} / ${unknownText}`);
  await page.close();
}

/* 5. No request may carry the phone, and another customer's order is never read. */
{
  const phones = [OWN_PHONE, STRANGER_PHONE, '0101234567', '201012345678'];
  const leaks = allSeen.filter((url) => phones.some((p) => url.replace(/\D/g, '').includes(p.slice(1))));
  check('no request URL carries a phone number', leaks.length === 0, leaks.join(' | '));
  const foreign = allSeen.filter((url) => url.includes(OTHER_ORDER));
  check('another customer order is never requested', foreign.length === 0, foreign.join(' | '));
  const statusReads = allSeen.filter((u) => u.includes('storefrontOrderStatus'));
  check('every order status read is the browser own order', statusReads.every((u) => u.includes(OWN_ORDER)), statusReads.join(' | '));
}

await browser.close();
server.close();
console.log(failures === 0 ? '\nall checkout points cases pass' : `\n${failures} case(s) failed`);
process.exit(failures === 0 ? 0 : 1);
