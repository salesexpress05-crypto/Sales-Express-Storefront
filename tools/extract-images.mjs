#!/usr/bin/env node
/* Pulls every image that the database stores inline as base64 and writes it to
   media/ as a real file with a content-addressed name.
   Run from the repository root:
     node tools/extract-images.mjs
   Reads only public nodes. Never writes to the database.

   What it writes
   --------------
   media/<sha1-16>.<ext>   the picture itself; the name is a hash of the bytes, so
                           re-running with the same data rewrites nothing and an
                           unchanged picture keeps its URL (no cache busting).
   media/manifest.json     a lookup table the page reads to turn an inline image
                           back into its file:
                             { "images": { "<len>:<prefix40>": { path, bytes, mime, hash } } }
                           The key is the length of the whole data URI plus the first
                           40 base64 characters after the comma. The browser can build
                           that key in one step from the string it already holds, so no
                           hashing and no extra request per image.

   Backwards compatibility
   -----------------------
   The page keeps the inline image as its fallback. If the manifest is missing, empty,
   or has no entry for an image, the data URI is used exactly as before. A store whose
   pictures are still inline therefore renders unchanged. */
import { readFile, writeFile, mkdir, readdir, unlink } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";

const DB = process.env.STOREFRONT_DB || "https://sales-express-be15c-default-rtdb.firebaseio.com";
const MEDIA_DIR = "media";
const MANIFEST = join(MEDIA_DIR, "manifest.json");
const IMAGE_RE = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/i;

const get = async (path) => {
  const response = await fetch(`${DB}/${path}.json`, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response.json();
};
const normKey = (key) => (/^s_[a-f0-9]{32}$/.test(key) ? key : null);
const activeStatuses = new Set(["active", "", null, undefined]);

/* The key the page rebuilds from the data URI. Must stay identical to mediaKeyOf()
   in storefront.js and stores.js. */
function keyOf(uri) {
  const comma = uri.indexOf(",");
  return `${uri.length}:${uri.slice(comma + 1, comma + 41)}`;
}

function sniff(buffer, declared) {
  if (buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "jpg";
  if (buffer.length > 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return "png";
  if (buffer.length > 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "webp";
  return declared === "jpeg" ? "jpg" : declared === "png" ? "png" : declared === "webp" ? "webp" : null;
}

const found = new Map();   // key -> { path, bytes, mime, hash }
const written = [];
const reused = [];
let scanned = 0;
let skipped = 0;
let inlineBytes = 0;

/* A record can already hold a media/ path instead of an inline picture: that is the
   migrated form, and the file it names has to survive the prune below. */
const MEDIA_PATH_RE = /^media\/[a-f0-9]{16}\.(jpe?g|png|webp)$/;
const referenced = new Set();

function collect(value, where) {
  if (typeof value !== "string" || !value) return;
  if (MEDIA_PATH_RE.test(value)) { referenced.add(value.split("/").pop()); return; }
  const match = IMAGE_RE.exec(value);
  if (!match) { if (value.startsWith("data:")) skipped += 1; return; }
  scanned += 1;
  inlineBytes += value.length;
  const key = keyOf(value);
  if (found.has(key)) return;
  const buffer = Buffer.from(match[2], "base64");
  const ext = sniff(buffer, match[1].toLowerCase());
  if (!ext || buffer.length < 64) { skipped += 1; return; }
  const hash = createHash("sha1").update(buffer).digest("hex").slice(0, 16);
  const path = `${MEDIA_DIR}/${hash}.${ext}`;
  found.set(key, { path, bytes: buffer.length, mime: `image/${match[1].toLowerCase()}`, hash });
  found.get(key).buffer = buffer;
}

const directory = (await get("storefrontDirectory")) || {};
for (const [storeKey, entry] of Object.entries(directory)) {
  if (!normKey(storeKey)) continue;
  if (!activeStatuses.has(entry?.status)) continue;
  collect(entry?.logo, `${storeKey}:logo`);
  let settings = {};
  try { settings = (await get(`storefrontPublic/${storeKey}/settings`)) || {}; } catch { settings = {}; }
  collect(settings.logoBase64, `${storeKey}:settings`);
  let products = {};
  try { products = (await get(`storefrontPublic/${storeKey}/products`)) || {}; } catch { products = {}; }
  for (const [productKey, product] of Object.entries(products)) {
    const images = Array.isArray(product?.images) ? product.images : [];
    images.forEach((image, index) => collect(image, `${storeKey}:${productKey}:${index}`));
  }
}

/* After the migration the database no longer carries inline pictures: every record
   points at a media/ file instead. This script cannot tell "there is nothing to prune"
   apart from "the pictures already live in media/", and pruning on the second reading
   would delete the files the live site serves. Refuse instead of guessing. */
if (scanned === 0 && referenced.size === 0) {
  console.error([
    "Refusing to run: the database carries no inline images and no media/ paths.",
    "Nothing here can tell an empty store apart from a wrong database URL, and a prune",
    "in that state would delete pictures the site may be serving. Nothing was written or deleted."
  ].join("\n"));
  process.exit(1);
}

await mkdir(MEDIA_DIR, { recursive: true });

/* Write the bytes; an existing file with the same hash already holds the same bytes. */
const keep = new Set();
for (const entry of found.values()) {
  keep.add(entry.path.split("/").pop());
  if (existsSync(entry.path)) { reused.push(entry.path); continue; }
  await writeFile(entry.path, entry.buffer);
  written.push(entry.path);
}

/* Drop files that no longer match any image, so replacing a picture does not leave
   the old one in the repo for ever. Only content-addressed names are touched. */
let removed = 0;
for (const name of await readdir(MEDIA_DIR)) {
  if (!/^[a-f0-9]{16}\.(jpg|png|webp)$/.test(name)) continue;
  if (keep.has(name) || referenced.has(name)) continue;
  await unlink(join(MEDIA_DIR, name));
  removed += 1;
}

const images = {};
for (const [key, entry] of [...found.entries()].sort((a, b) => a[1].path.localeCompare(b[1].path))) {
  images[key] = { path: entry.path, bytes: entry.bytes, mime: entry.mime, hash: entry.hash };
}
const manifest = {
  v: 1,
  source: "sales-express-storefront",
  note: "key = data URI length + ':' + first 40 base64 characters after the comma. The page uses this only when the inline image is present; without an entry it keeps the inline image.",
  images
};
const text = JSON.stringify(manifest, null, 2) + "\n";
let previous = "";
try { previous = await readFile(MANIFEST, "utf8"); } catch { previous = ""; }
/* No timestamp inside and no rewrite when identical: a re-run on unchanged data touches nothing. */
if (previous !== text) await writeFile(MANIFEST, text, "utf8");

const total = [...found.values()].reduce((sum, entry) => sum + entry.bytes, 0);
console.log(JSON.stringify({
  images: found.size,
  written: written.length,
  reused: reused.length,
  removed,
  scannedInline: scanned,
  skippedInline: skipped,
  inlineBytes,
  fileBytes: total,
  savedBytes: inlineBytes - total,
  manifestBytes: Buffer.byteLength(text)
}, null, 2));
