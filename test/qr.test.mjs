// Round-trip test: encode strings with our QR encoder, rasterise, decode with OpenCV.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { qrSVG } from "../public/qr.js";

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));

// This check needs two optional tools: sharp (to draw the QR as a picture) and Python's OpenCV
// (to read it back, like a phone camera would). If either is missing, skip rather than fail.
//   npm install --no-save sharp && pip3 install opencv-python-headless
function optional(name, paths) {
  for (const p of paths) { try { return require(p); } catch {} }
  return null;
}
const sharp = optional("sharp", ["sharp", "/opt/npm-tools/node_modules/sharp"]);
let opencv = false;
try { execFileSync("python3", ["-c", "import cv2"], { stdio: "ignore" }); opencv = true; } catch {}
const skip = !sharp || !opencv
  ? `needs ${[!sharp && "sharp (npm install --no-save sharp)", !opencv && "OpenCV (pip3 install opencv-python-headless)"].filter(Boolean).join(" and ")}`
  : false;

function rand(n) {
  const a = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let s = "";
  for (let i = 0; i < n; i++) s += a[Math.floor(Math.random() * a.length)];
  return s;
}

test("QR codes decode back to the original text (many lengths)", { skip }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "qr-"));
  const samples = [
    "https://example.com/",
    "https://reward.example.workers.dev/#c=" + rand(22),
    "https://reward.example.workers.dev/#s=" + rand(22),
    "https://a-much-longer-cafe-name.someone.workers.dev/#c=" + rand(22),
    "Café ☕ ünïcode",
  ];
  for (let n = 1; n <= 200; n += 7) samples.push(rand(n));
  const files = [];
  for (let i = 0; i < samples.length; i++) {
    const f = join(dir, `q${i}.png`);
    await sharp(Buffer.from(qrSVG(samples[i]))).resize(600, 600, { kernel: "nearest" }).png().toFile(f);
    files.push(f);
  }
  const decoded = JSON.parse(execFileSync("python3", [join(here, "qr-decode.py"), ...files]).toString());
  const failures = samples.filter((s, i) => decoded[i] !== s);
  assert.deepEqual(failures, [], `Failed to decode: ${failures.join(" | ")}`);
});
