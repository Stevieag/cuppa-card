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
for (const p of ["playwright", "/opt/npm-tools/node_modules/playwright"]) { try { playwright = require(p); break; } catch {} }
if (!playwright) {
  console.error("The end-to-end test needs Playwright, sharp and OpenCV, which aren't installed here:\n" +
    "  npm install --no-save playwright sharp && npx playwright install chromium && pip3 install opencv-python-headless\n" +
    "The main tests (npm test) don't need any of these.");
  process.exit(1);
}
const here = dirname(fileURLToPath(import.meta.url));
const shots = join(here, "..", "docs", "screenshots");
mkdirSync(shots, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), "reward-e2e-"));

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

// Catch leaks like "[object PointerEvent]" anywhere on the staff screen.
async function clean(page, where) {
  const text = await page.textContent("main");
  assert.ok(!/\[object \w+\]/.test(text), `stray "[object …]" text on the staff screen after ${where}`);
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
  await staff.page.fill("#pin", "kettle-orange-bench");
  await staff.page.fill("#pin2", "kettle-orange-bench");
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
  await staff.page.click("text=Done"); await clean(staff.page, "Done");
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
  await stranger.page.waitForSelector("text=Already have a card?");
  assert.match(await stranger.page.textContent("main"), /Camera app/);
  ok("re-scan is harmless; a phone without a card is told to use the Camera app");

  // 5. Redeem too early: refused, nothing lost
  await staff.page.click("text=Back to start"); await clean(staff.page, "Back to start");
  await staff.page.click("text=Free coffee");
  const early = await readQR(staff.page);
  await jean.page.goto(early);
  await jean.page.waitForSelector("text=5 of 10 stamps");
  assert.equal(await jean.page.textContent(".count"), "5 of 10");
  ok("free coffee refused at 5 of 10, card untouched");

  // 6. Top up to 11, then redeem: green screen, 1 stamp carried over
  await staff.page.click("text=Cancel"); await clean(staff.page, "Cancel");
  await staff.page.click("text=Add stamps");
  for (let i = 0; i < 5; i++) await staff.page.click("[aria-label='One more']");
  assert.equal(await staff.page.textContent("#count"), "6");
  await staff.page.click("#show-code");
  await jean.page.goto(await readQR(staff.page));
  await jean.page.waitForSelector("text=6 stamps added");
  await jean.page.waitForSelector('.ready .dance[aria-label="Free coffee ready!"]');
  assert.equal(await jean.page.textContent(".count"), "1 of 10", "progress shows the 1 left over, not 11 of 10");
  await staff.page.waitForSelector("text=✓ Done");
  await staff.page.click("text=Back to start"); await clean(staff.page, "Back to start");
  await staff.page.click("text=Free coffee");
  await jean.page.goto(await readQR(staff.page));
  await jean.page.waitForSelector(".free .dance .word span");
  assert.equal(await jean.page.getAttribute(".free .dance", "aria-label"), "Free coffee!");
  await jean.page.waitForTimeout(250); // catch the letters mid-dance
  await shot(jean.page, "09-customer-free-coffee");
  await jean.page.click(".free button");
  assert.equal(await jean.page.textContent(".count"), "1 of 10");
  await staff.page.waitForSelector("text=Free coffee claimed");
  await shot(staff.page, "10-staff-free-confirmed");
  ok("free coffee redeemed at 11: green screen on customer, staff confirmed, 1 stamp carried over");

  // 6b. Saved up lots: 26 stamps on a 10-stamp card shows "2 free coffees ready" and 6 of 10 towards the next
  const saver = await newPhone("saver");
  await staff.page.click("text=Back to start"); await clean(staff.page, "Back to start");
  await staff.page.click("text=New customer");
  await staff.page.fill("#start", "26");
  await staff.page.click("#make-card");
  await saver.page.goto(await readQR(staff.page));
  await saver.page.waitForSelector('.ready .dance[aria-label="2 free coffees ready!"]');
  assert.equal(await saver.page.textContent(".count"), "6 of 10");
  assert.equal(await saver.page.locator(".stamp.on").count(), 6);
  await saver.page.waitForSelector("text=4 more for another free coffee");
  await saver.page.waitForTimeout(300);
  await shot(saver.page, "14-customer-frees-ready");
  await staff.page.click("text=Done"); await clean(staff.page, "Done");
  ok("26 stamps: dancing '2 free coffees ready!' with 6 of 10 towards the next");

  // 6c. Exactly full (10 of 10): shows a full card until claimed, never an empty "0 of 10"
  const exact = await newPhone("exact");
  await staff.page.click("text=New customer");
  await staff.page.fill("#start", "10");
  await staff.page.click("#make-card");
  await exact.page.goto(await readQR(staff.page));
  await exact.page.waitForSelector('.ready .dance[aria-label="Free coffee ready!"]');
  assert.equal(await exact.page.textContent(".count"), "10 of 10");
  assert.equal(await exact.page.locator(".stamp.on").count(), 10);
  await exact.page.waitForSelector("text=Card full! Ask at the till for your free coffee.");
  assert.equal(await exact.page.locator("text=Towards your next one").count(), 0);
  await staff.page.click("text=Done"); await clean(staff.page, "Done");
  ok("exactly full card shows 10 of 10 and 'Card full', not an empty 0 of 10");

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
  const newShort = await staff.page.textContent("#shortcode");
  assert.notEqual(replacedUrl, cardUrl);
  await newPhoneJean.page.goto(replacedUrl);
  await newPhoneJean.page.waitForSelector("text=Your card is saved");
  assert.equal(await newPhoneJean.page.textContent(".count"), "1 of 10");
  await jean.page.goto(`${base}/`);
  await jean.page.waitForSelector("text=This card was replaced");
  ok("lost card replaced: stamps moved, old phone and old photo stop working");

  // 11. Activity log
  await staff.page.click("text=Done"); await clean(staff.page, "Done");
  await staff.page.click("text=Today");
  await staff.page.waitForSelector(".stats");
  await shot(staff.page, "13-staff-today");
  const stats = await staff.page.textContent(".stats");
  assert.match(stats, /9\s*stamps/);
  assert.match(stats, /1\s*free coffees/);
  ok("activity screen shows 9 stamps and 1 free coffee today");

  // 11b. Logo and brand palette: upload a big logo, pick a colour from it, dark background
  const sharpLib = (() => { try { return require("sharp"); } catch { return require("/opt/npm-tools/node_modules/sharp"); } })();
  const logoFile = join(tmp, "logo.png");
  await sharpLib({ create: { width: 1200, height: 600, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="600"><circle cx="300" cy="300" r="280" fill="#d9480f"/><rect x="640" y="120" width="500" height="360" rx="40" fill="#1b6e5a"/></svg>') }])
    .png().toFile(logoFile);
  await staff.page.click("text=Back"); await clean(staff.page, "Back");
  await staff.page.click("text=Settings");
  await staff.page.setInputFiles("#s-logo", logoFile);
  await staff.page.waitForSelector("#logo-preview-img");
  await staff.page.waitForSelector(".swatches[aria-label='Colours from logo'] .swatch");
  const picked = await staff.page.getAttribute(".swatches[aria-label='Colours from logo'] .swatch", "title");
  assert.ok(["#d9480f", "#1b6e5a"].some((c) => Math.hypot(...[1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) - parseInt(picked.slice(i, i + 2), 16))) < 30), `swatch ${picked} comes from the logo`);
  await staff.page.click(".swatches[aria-label='Colours from logo'] .swatch");
  assert.equal(await staff.page.inputValue("#s-colour"), picked);
  await staff.page.fill("#s-bg", "#14213d");
  await staff.page.dispatchEvent("#s-bg", "input");
  await staff.page.fill("#s-pin", "kettle-orange-bench");
  await staff.page.click("button:has-text('Save')");
  await staff.page.waitForSelector("text=Saved.");
  const staffLogo = await staff.page.waitForSelector(".brand img.logo");
  const natural = await staffLogo.evaluate((i) => [i.naturalWidth, i.naturalHeight]);
  assert.ok(natural[0] <= 400 && natural[0] > 0, `logo shrunk to ${natural} before upload`);
  await newPhoneJean.page.goto(`${base}/`);
  await newPhoneJean.page.waitForSelector(".brand img.logo");
  const colours = await newPhoneJean.page.evaluate(() => [getComputedStyle(document.body).color, getComputedStyle(document.body).backgroundColor]);
  assert.equal(colours[1], "rgb(20, 33, 61)", "dark background applied");
  assert.equal(colours[0], "rgb(247, 243, 238)", "text switched to light so it stays readable");
  await shot(newPhoneJean.page, "15-customer-logo-palette");
  await shot(staff.page, "16-staff-logo-palette");
  ok(`logo shrunk to ${natural.join("x")}, colour ${picked} picked from it, dark palette with readable text on the customer card`);

  // 11c. Daily limit (e.g. a wine bar): second stamp within 24 hours refused, both phones told
  await staff.page.click("text=Settings");
  await staff.page.fill("#s-daily", "1");
  await staff.page.fill("#s-pin", "kettle-orange-bench");
  await staff.page.click("button:has-text('Save')");
  await staff.page.waitForSelector("text=Saved.");
  const wine = await newPhone("wine");
  await staff.page.click("text=New customer");
  await staff.page.click("#make-card");
  await wine.page.goto(await readQR(staff.page));
  await wine.page.waitForSelector("text=Your card is saved");
  await staff.page.click("text=Done"); await clean(staff.page, "Done");
  for (let i = 0; i < 2; i++) {
    await staff.page.click("text=Add stamps");
    await staff.page.click("#show-code");
    await wine.page.goto(await readQR(staff.page));
    if (i === 0) {
      await wine.page.waitForSelector("text=1 stamp added");
      await staff.page.waitForSelector("text=✓ Done");
      await staff.page.click("text=Back to start"); await clean(staff.page, "Back to start");
    }
  }
  await wine.page.waitForSelector("text=Nothing was added");
  await staff.page.waitForSelector("text=Not added");
  assert.match(await staff.page.textContent(".banner"), /limit is 1/);
  await shot(staff.page, "17-staff-daily-limit");
  await staff.page.click("text=Back to start"); await clean(staff.page, "Back to start");
  await staff.page.click("text=Settings");
  await staff.page.fill("#s-daily", "");
  await staff.page.fill("#s-pin", "kettle-orange-bench");
  await staff.page.click("button:has-text('Save')");
  await staff.page.waitForSelector("text=Saved.");
  ok("daily limit 1: second stamp refused, customer and staff both told why; limit switched back off");

  // 12. Delete a card: the customer's phone is told and starts fresh
  await staff.page.click("text=Find a card");
  await staff.page.fill("#find", newShort);
  await staff.page.click("#find-go");
  await staff.page.waitForSelector(`text=Card ${newShort}`);
  await staff.page.click("#delete-card");
  await staff.page.waitForSelector(`text=Card ${newShort} deleted`);
  await newPhoneJean.page.goto(`${base}/`);
  await newPhoneJean.page.waitForSelector("text=No card on this phone yet");
  await newPhoneJean.page.goto(replacedUrl); // the backup photo no longer works either
  await newPhoneJean.page.waitForSelector("text=No card on this phone yet");
  ok("card deleted: customer phone and backup photo both stop working");

  // 13. Force logout from Settings: this phone lands on the log-in screen
  await staff.page.goto(`${base}/staff`);
  await staff.page.click("text=Settings");
  await staff.page.click("#logout-all");
  await staff.page.waitForSelector("text=Every staff phone has been logged out");
  await staff.page.fill("#pin", "kettle-orange-bench");
  await staff.page.click("button:has-text('Log in')");
  await staff.page.waitForSelector("text=Add stamps");
  ok("'Log out every staff phone' works and the password still logs back in");

  // 14. Security headers on pages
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
