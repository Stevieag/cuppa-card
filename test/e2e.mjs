// End-to-end test: a real browser plays the staff phone and the customer phones.
// Every QR code is read off the screen with OpenCV, exactly as a phone camera would.
// Needs Playwright with Chromium, Python 3 and OpenCV (pip install opencv-python-headless).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { startServer } from "../dev/server.js";

const require = createRequire(import.meta.url);
let playwright;
try { playwright = require("playwright"); } catch { playwright = require("/opt/npm-tools/node_modules/playwright"); }
const here = dirname(fileURLToPath(import.meta.url));
const shots = join(here, "..", "docs", "screenshots");
mkdirSync(shots, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), "cuppa-e2e-"));

const PORT = 8799;
const srv = await startServer({ port: PORT, dbPath: join(tmp, "e2e.db"), quiet: true });
const base = `http://localhost:${PORT}`;
const browser = await playwright.chromium.launch();
const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const errors = [];
let step = 0;

async function newPhone(name) {
  const ctx = await browser.newContext(phone);
  const page = await ctx.newPage();
  // Expected API refusals (404/409) show as "Failed to load resource"; anything else is a real error.
  page.on("console", (m) => { if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) errors.push(`${name}: ${m.text()}`); });
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
  page.on("dialog", (d) => d.accept());
  return { ctx, page };
}

async function readQR(page) {
  const f = join(tmp, `qr${step++}.png`);
  await page.locator(".qr").first().screenshot({ path: f });
  const [text] = JSON.parse(execFileSync("python3", [join(here, "qr-decode.py"), f]).toString());
  assert.ok(text, "QR on screen could not be decoded");
  assert.equal(text, await page.locator(".qr").first().getAttribute("data-qr"), "decoded QR matches intended URL");
  return text;
}

const shot = (page, name) => page.screenshot({ path: join(shots, `${name}.png`) });
function ok(msg) { console.log(`  ✓ ${msg}`); }

try {
  const staff = await newPhone("staff");
  const jean = await newPhone("jean");
  const stranger = await newPhone("stranger");

  // 1. First-time setup
  await staff.page.goto(`${base}/staff`);
  await staff.page.fill("#name", "The Mock Café");
  await staff.page.fill("#needed", "10");
  await staff.page.fill("#pin", "246810");
  await staff.page.fill("#pin2", "246810");
  await shot(staff.page, "01-staff-setup");
  await staff.page.click("text=Finish setup");
  await staff.page.waitForSelector("text=All set up");
  await shot(staff.page, "02-staff-home");
  ok("café set up from the staff phone");

  // 2. New customer, carrying 2 stamps from paper
  await staff.page.click("text=New customer");
  await staff.page.fill("#start", "2");
  await staff.page.fill("#note", "Jean");
  await staff.page.click("#make-card");
  await staff.page.waitForSelector("#shortcode");
  const shortCode = await staff.page.textContent("#shortcode");
  await shot(staff.page, "03-staff-new-card");
  const cardUrl = await readQR(staff.page);
  assert.match(cardUrl, /#c=[A-Za-z0-9_-]{22}$/);
  await jean.page.goto(cardUrl);
  await jean.page.waitForSelector("text=Your card is saved");
  assert.equal(await jean.page.textContent(".count"), "2 of 10");
  assert.ok(!jean.page.url().includes("#"), "card code removed from address bar");
  await shot(jean.page, "04-customer-joined");
  await staff.page.waitForSelector("text=The card is open on their phone", { timeout: 6000 });
  ok(`new card ${shortCode} scanned on customer phone with 2 paper stamps carried over; staff screen confirmed`);

  // 3. Add 3 stamps
  await staff.page.click("text=Done");
  await staff.page.click("text=Add stamps");
  await staff.page.click(".quick >> text=3");
  await shot(staff.page, "05-staff-choose-stamps");
  await staff.page.click("#show-code");
  await staff.page.waitForSelector(".qr");
  await shot(staff.page, "06-staff-stamp-code");
  const stampUrl = await readQR(staff.page);
  await jean.page.goto(stampUrl);
  await jean.page.waitForSelector("text=3 stamps added");
  assert.equal(await jean.page.textContent(".count"), "5 of 10");
  await shot(jean.page, "07-customer-stamped");
  await staff.page.waitForSelector("text=✓ Done", { timeout: 6000 });
  assert.match(await staff.page.textContent(".banner"), /now have 5 of 10/);
  await shot(staff.page, "08-staff-confirmed");
  ok("3 stamps added by scanning; both phones show 5 of 10");

  // 4. Scanning the same code again changes nothing; another phone can't use it
  await jean.page.goto(stampUrl);
  await jean.page.waitForSelector("text=already on your card");
  assert.equal(await jean.page.textContent(".count"), "5 of 10");
  await stranger.page.goto(stampUrl);
  await stranger.page.waitForSelector("text=No card on this phone yet");
  ok("re-scan is harmless; a phone without a card is told to ask at the till");

  // 5. Redeem too early: refused, nothing lost
  await staff.page.click("text=Back to start");
  await staff.page.click("text=Free coffee");
  const early = await readQR(staff.page);
  await jean.page.goto(early);
  await jean.page.waitForSelector("text=5 of 10 stamps");
  assert.equal(await jean.page.textContent(".count"), "5 of 10");
  ok("free coffee refused at 5 of 10, card untouched");

  // 6. Top up to 11, then redeem: green screen, 1 stamp carried over
  await staff.page.click("text=Cancel");
  await staff.page.click("text=Add stamps");
  for (let i = 0; i < 5; i++) await staff.page.click("[aria-label='One more']");
  assert.equal(await staff.page.textContent("#count"), "6");
  await staff.page.click("#show-code");
  await jean.page.goto(await readQR(staff.page));
  await jean.page.waitForSelector("text=6 stamps added");
  await jean.page.waitForSelector("text=You've earned a free coffee");
  await staff.page.waitForSelector("text=✓ Done");
  await staff.page.click("text=Back to start");
  await staff.page.click("text=Free coffee");
  await jean.page.goto(await readQR(staff.page));
  await jean.page.waitForSelector(".free .dance span");
  assert.equal(await jean.page.getAttribute(".free .dance", "aria-label"), "Free coffee!");
  await jean.page.waitForTimeout(250); // catch the letters mid-dance
  await shot(jean.page, "09-customer-free-coffee");
  await jean.page.click(".free button");
  assert.equal(await jean.page.textContent(".count"), "1 of 10");
  await staff.page.waitForSelector("text=Free coffee claimed");
  await shot(staff.page, "10-staff-free-confirmed");
  ok("free coffee redeemed at 11: green screen on customer, staff confirmed, 1 stamp carried over");

  // 7. Counter poster QR just shows the card
  await staff.page.goto(`${base}/poster`);
  await staff.page.waitForSelector(".qr");
  await shot(staff.page, "11-counter-poster");
  const posterUrl = await readQR(staff.page);
  await jean.page.goto(posterUrl);
  await jean.page.waitForSelector(".count");
  assert.equal(await jean.page.textContent(".count"), "1 of 10");
  ok("counter poster QR opens the card and adds nothing");

  // 8. Safari-style storage wipe: the cookie brings the card back
  await jean.page.evaluate(() => localStorage.clear());
  await jean.page.goto(`${base}/`);
  await jean.page.waitForSelector(".count");
  assert.equal(await jean.page.textContent(".count"), "1 of 10");
  ok("card survives the browser's storage being cleared (cookie backup)");

  // 9. New phone: scan the backup photo of the card QR
  const newPhoneJean = await newPhone("jean-new-phone");
  await newPhoneJean.page.goto(cardUrl);
  await newPhoneJean.page.waitForSelector("text=Your card is saved");
  assert.equal(await newPhoneJean.page.textContent(".count"), "1 of 10");
  ok("new phone: scanning the backup photo restores the card");

  // 10. Photo lost: staff finds the card by its short code and replaces it
  await staff.page.goto(`${base}/staff`);
  await staff.page.click("text=Find a card");
  await staff.page.fill("#find", shortCode.toLowerCase().replace("-", " "));
  await staff.page.click("#find-go");
  await staff.page.waitForSelector(`text=Card ${shortCode}`);
  await shot(staff.page, "12-staff-find-card");
  await staff.page.click("text=Lost or stolen: replace card");
  await staff.page.waitForSelector("#shortcode");
  const replacedUrl = await readQR(staff.page);
  assert.notEqual(replacedUrl, cardUrl);
  await newPhoneJean.page.goto(replacedUrl);
  await newPhoneJean.page.waitForSelector("text=Your card is saved");
  assert.equal(await newPhoneJean.page.textContent(".count"), "1 of 10");
  await jean.page.goto(`${base}/`);
  await jean.page.waitForSelector("text=This card was replaced");
  ok("lost card replaced: stamps moved, old phone and old photo stop working");

  // 11. Activity log
  await staff.page.click("text=Done");
  await staff.page.click("text=Today");
  await staff.page.waitForSelector(".stats");
  await shot(staff.page, "13-staff-today");
  const stats = await staff.page.textContent(".stats");
  assert.match(stats, /9\s*stamps/);
  assert.match(stats, /1\s*free coffees/);
  ok("activity screen shows 9 stamps and 1 free coffee today");

  // 12. Security headers on pages
  const res = await staff.page.request.get(`${base}/staff`);
  assert.match(res.headers()["content-security-policy"], /script-src 'self'/);
  ok("pages served with a strict Content-Security-Policy");

  assert.deepEqual(errors, [], "no browser console errors");
  ok("no browser console errors on any phone (CSP clean)");
  console.log("\nEnd-to-end: all passed.");
} catch (e) {
  console.error("\nEND-TO-END FAILED:", e.message);
  if (errors.length) console.error("Console errors:", errors);
  process.exitCode = 1;
} finally {
  await browser.close();
  await srv.close();
}
