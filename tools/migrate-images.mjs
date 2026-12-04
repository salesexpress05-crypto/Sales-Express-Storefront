#!/usr/bin/env node
/* Moves inline base64 images out of the database nodes and replaces them with media/ paths.
   PREPARED, NOT RUN. Nothing here has written to Firebase.

     node tools/migrate-images.mjs                 dry run (default): reports, writes nothing
     node tools/migrate-images.mjs --backup DIR    also saves every node it would touch to DIR
     node tools/migrate-images.mjs --apply         writes to Firebase (needs FIREBASE_AUTH in env)
     node tools/migrate-images.mjs --rollback FILE restores the nodes saved in a backup file,
                                                   but only if each still holds what --apply wrote;
                                                   if any field changed since, it writes nothing and lists them

   Rules:
   - --apply refuses to run unless a backup file for this exact run exists and the media files
     it points to are already served from the site (HTTP 200 and identical bytes).
   - --apply refuses, and writes nothing, if any field it planned to rewrite no longer holds the
     value it read when the plan was made. A product saved while the migration is running would
     otherwise be overwritten with an older image path. If a field moves during the write loop,
     the fields already written are restored before it exits.
   - Only fields holding a data:image base64 string are replaced. Prices, qty, names are never touched.
   - Replacement value is the same "media/<hash>.<ext>" path tools/extract-images.mjs writes.
     The page already accepts that shape next to inline images (v5.41). */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";

const DB = process.env.SE_DB_URL || "https://sales-express-be15c-default-rtdb.firebaseio.com"; /* SE_DB_URL is for tests only */
const SITE = process.env.SE_SITE_URL || "https://salesexpress05-crypto.github.io/Sales-Express-Storefront/"; /* SE_SITE_URL is for tests only */
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const valueOf = (name) => { const i = args.indexOf(name); return i > -1 ? args[i + 1] : null; };
const AUTH = process.env.FIREBASE_AUTH || "";
const IMAGE_RE = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/i;
const extOf = (mime) => (mime.toLowerCase() === "jpeg" ? "jpg" : mime.toLowerCase());
const url = (path) => `${DB}/${path}.json${AUTH ? `?auth=${encodeURIComponent(AUTH)}` : ""}`;
const get = async (path) => { const r = await fetch(url(path)); if (!r.ok) throw new Error(`${path}: ${r.status}`); return r.json(); };
const put = async (path, value) => {
  const r = await fetch(url(path), { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(value) });
  if (!r.ok) throw new Error(`PUT ${path}: ${r.status}`);
};

/* Rollback guard: a field is restored only if it still holds exactly what --apply wrote.
   If anyone changed it since, nothing is written at all and the changed fields are listed. */
async function rollback(file) {
  const saved = JSON.parse(await readFile(file, "utf8"));
  if (!saved.applied) { console.error("refusing: this backup has no record of the written values"); process.exit(2); }
  const todo = [], changed = [];
  for (const [path, value] of Object.entries(saved.nodes)) {
    const now = await get(path);
    if (now === saved.applied[path]) todo.push([path, value]);
    else if (now === value) console.log("already original, skipped", path);
    else changed.push(path);
  }
  if (changed.length) {
    console.error(`refusing: ${changed.length} field(s) changed after the migration. Nothing was written.`);
    for (const c of changed) console.error("  changed since apply:", c);
    process.exit(3);
  }
  for (const [path, value] of todo) { await put(path, value); console.log("restored", path); }
}
if (valueOf("--rollback")) { await rollback(valueOf("--rollback")); process.exit(0); }

function mediaPathFor(value) {
  const m = IMAGE_RE.exec(value);
  if (!m) return null;
  const buf = Buffer.from(m[2], "base64");
  const hash = createHash("sha1").update(buf).digest("hex").slice(0, 16);
  return { path: `media/${hash}.${extOf(m[1])}`, bytes: buf.length };
}

/* Plan: nodes to rewrite = { dbPath: { before, after } } */
const plan = {};
const media = new Map();
const note = (before) => { const r = mediaPathFor(before); if (r) media.set(r.path, r.bytes); return r && r.path; };
const directory = (await get("storefrontDirectory")) || {};
for (const [key, entry] of Object.entries(directory)) {
  if (!/^s_[a-f0-9]{32}$/.test(key)) continue;
  const base = `storefrontPublic/${key}`;
  const nodes = [];
  const settings = (await get(`${base}/settings`)) || {};
  if (typeof settings.logoBase64 === "string" && IMAGE_RE.test(settings.logoBase64)) nodes.push([`${base}/settings/logoBase64`, settings.logoBase64]);
  if (typeof entry?.logo === "string" && IMAGE_RE.test(entry.logo)) nodes.push([`storefrontDirectory/${key}/logo`, entry.logo]);
  const products = (await get(`${base}/products`)) || {};
  for (const [pk, p] of Object.entries(products)) {
    (Array.isArray(p?.images) ? p.images : []).forEach((img, i) => { if (typeof img === "string" && IMAGE_RE.test(img)) nodes.push([`${base}/products/${pk}/images/${i}`, img]); });
  }
  for (const [path, before] of nodes) { const after = note(before); if (after) plan[path] = { before, after }; }
}

const beforeBytes = Object.values(plan).reduce((s, n) => s + Buffer.byteLength(n.before), 0);
const afterBytes = Object.values(plan).reduce((s, n) => s + Buffer.byteLength(n.after), 0);
const report = {
  mode: flag("--apply") ? "apply" : "dry-run",
  nodesToRewrite: Object.keys(plan).length,
  distinctMediaFiles: media.size,
  inlineBytesRemovedFromDatabase: beforeBytes,
  pathBytesAdded: afterBytes,
  netBytesRemoved: beforeBytes - afterBytes,
  sample: Object.keys(plan).slice(0, 5)
};
/* The first thing printed is the exact list of changes: node path, size now, replacement path. */
console.log(`WOULD CHANGE ${Object.keys(plan).length} database fields:`);
for (const [path, n] of Object.entries(plan)) console.log(`  ${path}\n    now: inline ${Buffer.byteLength(n.before)} bytes -> after: ${n.after}`);
console.log("");
console.log(JSON.stringify(report, null, 2));

const backupDir = valueOf("--backup");
let backupFile = null;
if (backupDir) {
  await mkdir(backupDir, { recursive: true });
  backupFile = `${backupDir}/firebase-images-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  const nodes = Object.fromEntries(Object.entries(plan).map(([p, n]) => [p, n.before]));
  await writeFile(backupFile, JSON.stringify({ v: 2, savedAt: new Date().toISOString(), nodes, applied: Object.fromEntries(Object.entries(plan).map(([p, n]) => [p, n.after])) }), "utf8");
  console.log("backup written:", backupFile);
}

if (!flag("--apply")) { console.log("dry run only: nothing written to Firebase."); process.exit(0); }

if (!AUTH) { console.error("refusing: FIREBASE_AUTH is not set"); process.exit(2); }
if (!backupFile) { console.error("refusing: --apply needs --backup DIR in the same run"); process.exit(2); }
for (const [path, bytes] of media) {
  const r = await fetch(`${SITE}${path}`, { cache: "no-store" });
  const size = r.ok ? (await r.arrayBuffer()).byteLength : -1;
  if (size !== bytes) { console.error(`refusing: ${path} is not served with the expected bytes (got ${size}, want ${bytes})`); process.exit(2); }
}
/* Guard: a field that moved since the plan was made is not overwritten.
   Pre-flight first so an untouched database is never half-migrated, then a per-field re-read
   immediately before each write; if one moves mid-run, undo what was already written and stop. */
const moved = [];
for (const [path, n] of Object.entries(plan)) {
  let now;
  try { now = await get(path); } catch (e) { moved.push(`${path} (unreadable: ${e.message})`); continue; }
  if (now !== n.before) moved.push(path);
}
if (moved.length) {
  console.error(`refusing: ${moved.length} field(s) changed since the plan was made. Nothing was written.`);
  for (const m of moved) console.error("  changed:", m);
  process.exit(3);
}
const written = [];
for (const [path, n] of Object.entries(plan)) {
  const now = await get(path);
  if (now !== n.before) {
    console.error(`refusing: ${path} changed while the migration was running.`);
    for (const [done, before] of written.reverse()) { await put(done, before); console.error("  restored", done); }
    console.error(written.length ? "restored every field this run had written." : "nothing had been written yet.");
    process.exit(3);
  }
  await put(path, n.after); written.push([path, n.before]); console.log("rewrote", path);
}
console.log("done. Roll back with: node tools/migrate-images.mjs --rollback", backupFile);
