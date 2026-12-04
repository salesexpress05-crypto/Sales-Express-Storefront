#!/usr/bin/env node
/* Guard tests for tools/migrate-images.mjs --apply. No network, no Firebase: a local HTTP server
   stands in for the database and the site, and the tool runs against it as a child process.

     node tools/migrate-images.guard.test.mjs

   Three cases: a clean apply writes every planned field; a field that moves between the pre-flight
   and the write loop makes the run refuse and undo what it had already written; a field that
   already differs at the pre-flight makes it write nothing at all. */
import http from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const TOOL = new URL("./migrate-images.mjs", import.meta.url).pathname;
const KEY = "s_" + "a".repeat(32);

function dataUrl(bytes) { return "data:image/jpeg;base64," + bytes.toString("base64"); }
function mediaName(bytes) { return "media/" + createHash("sha1").update(bytes).digest("hex").slice(0, 16) + ".jpg"; }

const logo = randomBytes(3000), prod1 = randomBytes(5000), prod2 = randomBytes(4000);
const media = new Map([[mediaName(logo), logo], [mediaName(prod1), prod1], [mediaName(prod2), prod2]]);

function freshDb() {
  return {
    storefrontDirectory: { [KEY]: { name: "Test", logo: dataUrl(logo) } },
    storefrontPublic: { [KEY]: {
      settings: { storeName: "Test", logoBase64: dataUrl(logo) },
      products: { p1: { name: "One", images: [dataUrl(prod1)] }, p2: { name: "Two", images: [dataUrl(prod2)] } }
    } }
  };
}

function resolve(db, path) {
  return path.split("/").reduce((o, k) => (o == null ? undefined : o[k]), db);
}
function setPath(db, path, value) {
  const parts = path.split("/"); let o = db;
  for (const k of parts.slice(0, -1)) { if (o[k] == null) o[k] = {}; o = o[k]; }
  o[parts[parts.length - 1]] = value;
}

async function run(mutator) {
  const db = freshDb();
  const writes = [];
  let gets = 0;
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    let body = "";
    for await (const c of req) body += c;
    if (url.pathname.startsWith("/media/")) {
      const name = url.pathname.slice(1);
      const buf = media.get(name);
      if (!buf) { res.writeHead(404); return res.end("no"); }
      res.writeHead(200); return res.end(buf);
    }
    const path = decodeURIComponent(url.pathname.replace(/^\//, "").replace(/\.json$/, ""));
    if (req.method === "PUT") { setPath(db, path, JSON.parse(body)); writes.push(path); res.writeHead(200); return res.end("null"); }
    gets++;
    let value = resolve(db, path);
    if (mutator) { const m = mutator(path, gets); if (m !== undefined) value = m; }
    res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(value ?? null));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const backupDir = await mkdtemp(join(tmpdir(), "mig-"));
  const child = spawn("node", [TOOL, "--apply", "--backup", backupDir], {
    env: { ...process.env, SE_DB_URL: `http://127.0.0.1:${port}`, SE_SITE_URL: `http://127.0.0.1:${port}/`, FIREBASE_AUTH: "test" }
  });
  let out = "", err = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (err += d));
  const code = await new Promise((r) => child.on("close", r));
  await new Promise((r) => server.close(r));
  await rm(backupDir, { recursive: true, force: true });
  return { code, out, err, db, writes };
}

const results = [];
// A: clean run
{
  const r = await run(null);
  const ok = r.code === 0 && r.writes.length === 4
    && resolve(r.db, `storefrontPublic/${KEY}/settings/logoBase64`) === mediaName(logo)
    && resolve(r.db, `storefrontPublic/${KEY}/products/p1/images/0`) === mediaName(prod1);
  results.push(["clean apply writes all 4 fields", ok, `exit=${r.code} writes=${r.writes.length}`]);
}
// B: a field moves between the pre-flight and the write loop
{
  let n = 0;
  const target = `storefrontPublic/${KEY}/products/p2/images/0`;
  const r = await run((path) => {
    if (path !== target) return undefined;
    n++;
    if (n >= 2) return dataUrl(randomBytes(4000)); // someone saved the product mid-run
    return undefined;
  });
  const restored = resolve(r.db, `storefrontPublic/${KEY}/settings/logoBase64`) === dataUrl(logo)
    && resolve(r.db, `storefrontPublic/${KEY}/products/p1/images/0`) === dataUrl(prod1);
  results.push(["mid-run change refuses and undoes earlier writes", r.code === 3 && restored, `exit=${r.code} restored=${restored}`]);
}
// C: a field already differs at the pre-flight
{
  const target = `storefrontDirectory/${KEY}/logo`;
  const r = await run((path) => (path === target ? dataUrl(randomBytes(2000)) : undefined));
  results.push(["pre-flight mismatch writes nothing", r.code === 3 && r.writes.length === 0, `exit=${r.code} writes=${r.writes.length}`]);
}
for (const [name, ok, detail] of results) console.log(`${ok ? "PASS" : "FAIL"}  ${name}  (${detail})`);
process.exit(results.every((r) => r[1]) ? 0 : 1);
