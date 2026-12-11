// Local "mock café" server. Runs the real Worker code against a local SQLite file.
// Usage:  node dev/server.js            (then open http://localhost:8787/staff)
//         PORT=9000 DB=./my-cafe.db node dev/server.js
import http from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, extname, dirname, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { networkInterfaces } from "node:os";
import { createD1 } from "./d1-shim.js";
import worker from "../src/worker.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = join(root, "public");
const PORT = Number(process.env.PORT || 8787);
const DB_PATH = process.env.DB || join(root, "dev", "local-cafe.db");

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".ico": "image/x-icon",
};

// Read the same security headers Cloudflare will apply from public/_headers.
async function loadHeaders() {
  const out = {};
  try {
    const text = await readFile(join(publicDir, "_headers"), "utf8");
    for (const line of text.split("\n")) {
      const m = line.match(/^\s+([A-Za-z-]+):\s*(.+)$/);
      if (m) out[m[1]] = m[2].trim();
    }
  } catch {}
  return out;
}

export async function startServer({ port = PORT, dbPath = DB_PATH, quiet = false, clock } = {}) {
  const db = createD1(dbPath);
  const securityHeaders = await loadHeaders();
  const env = {
    DB: db,
    SETUP_CODE: process.env.SETUP_CODE || "",
    __now: clock,
    ASSETS: {
      async fetch(req) {
        const url = new URL(req.url);
        let p = decodeURIComponent(url.pathname);
        if (p.endsWith("/")) p += "index.html";
        if (!extname(p)) p += ".html";
        const file = normalize(join(publicDir, p));
        if (!file.startsWith(publicDir) || p.includes("_headers") || !existsSync(file)) {
          return new Response("Not found", { status: 404 });
        }
        return new Response(await readFile(file), {
          headers: { "content-type": TYPES[extname(file)] || "application/octet-stream", ...securityHeaders },
        });
      },
    },
  };

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const request = new Request(`http://${req.headers.host}${req.url}`, {
      method: req.method,
      headers: Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, String(v)])),
      body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks),
    });
    request.headers.set("cf-connecting-ip", req.socket.remoteAddress || "local");
    const response = await worker.fetch(request, env, {});
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  });

  await new Promise((r) => server.listen(port, "0.0.0.0", r));
  if (!quiet) {
    const ips = Object.values(networkInterfaces()).flat().filter((i) => i && i.family === "IPv4" && !i.internal).map((i) => i.address);
    console.log(`\nReward Card mock café is running.\n`);
    console.log(`  On this computer:  http://localhost:${port}/staff`);
    for (const ip of ips) console.log(`  On your phone:     http://${ip}:${port}/staff   (same Wi-Fi)`);
    console.log(`\n  Data file: ${dbPath}\n  Press Ctrl+C to stop.\n`);
  }
  return { server, db, port, close: () => new Promise((r) => { server.close(() => { db.close(); r(); }); }) };
}

if (import.meta.url === `file://${process.argv[1]}`) startServer();
