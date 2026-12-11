// API tests: run the real Worker against an in-memory SQLite D1 stand-in.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker, { _resetForTests } from "../src/worker.js";
import { createD1 } from "../dev/d1-shim.js";
import { hashPin } from "../src/lib.js";
import { resetSQL, checkPassword, logoutSQL, databaseName } from "../scripts/reset-password.mjs";

let env, clock;

beforeEach(() => {
  _resetForTests();
  clock = 1_800_000_000_000;
  env = { DB: createD1(":memory:"), __now: () => clock };
});

async function call(method, path, body, { token, ip = "1.1.1.1" } = {}) {
  const headers = { "content-type": "application/json", "cf-connecting-ip": ip };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await worker.fetch(new Request(`https://cafe.test${path}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  }), env, {});
  return { status: res.status, data: await res.json(), headers: res.headers };
}

const SHOP = { name: "Mock Café", reward: "coffee", needed: 10, colour: "#6b4226", password: "kettle-orange-bench" };

async function setup() {
  const r = await call("POST", "/api/setup", SHOP);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data.token;
}

async function newCard(staff, startStamps = 0) {
  const r = await call("POST", "/api/staff/cards", { startStamps }, { token: staff });
  assert.equal(r.status, 200);
  return r.data;
}

async function code(staff, kind, n) {
  const r = await call("POST", "/api/staff/codes", { kind, n }, { token: staff });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data.token;
}

test("before setup: info says not configured, staff routes refuse", async () => {
  assert.deepEqual((await call("GET", "/api/info")).data, { configured: false, setupCodeRequired: false });
  assert.equal((await call("POST", "/api/staff/login", { password: "anything-at-all" })).status, 409);
  assert.equal((await call("POST", "/api/card", { id: "x" })).status, 409);
});

test("setup validates input and can only happen once", async () => {
  assert.equal((await call("POST", "/api/setup", { ...SHOP, password: "123456" })).status, 400, "6-digit PIN refused");
  assert.equal((await call("POST", "/api/setup", { ...SHOP, password: "short" })).status, 400);
  assert.equal((await call("POST", "/api/setup", { ...SHOP, password: "aaaaaaaaaaaa" })).status, 400, "one repeated character refused");
  assert.equal((await call("POST", "/api/setup", { ...SHOP, needed: 1 })).status, 400);
  assert.equal((await call("POST", "/api/setup", { ...SHOP, colour: "red" })).status, 400);
  await setup();
  const again = await call("POST", "/api/setup", { ...SHOP, name: "Hijack" });
  assert.equal(again.status, 409);
  assert.equal((await call("GET", "/api/info")).data.name, "Mock Café");
});

test("optional SETUP_CODE is enforced", async () => {
  env.SETUP_CODE = "letmein";
  assert.equal((await call("POST", "/api/setup", SHOP)).status, 403);
  assert.equal((await call("POST", "/api/setup", { ...SHOP, setupCode: "letmein" })).status, 200);
});

test("staff endpoints need a valid session", async () => {
  await setup();
  assert.equal((await call("POST", "/api/staff/cards", {})).status, 401);
  assert.equal((await call("POST", "/api/staff/cards", {}, { token: "forged.token" })).status, 401);
  const login = await call("POST", "/api/staff/login", { password: SHOP.password });
  assert.equal(login.status, 200);
  assert.equal((await call("POST", "/api/staff/cards", {}, { token: login.data.token })).status, 200);
});

test("sessions expire after 30 days", async () => {
  const staff = await setup();
  clock += 31 * 24 * 3600 * 1000;
  assert.equal((await call("POST", "/api/staff/cards", {}, { token: staff })).status, 401);
});

test("wrong passwords lock out that address after 5 tries, for 15 minutes", async () => {
  await setup();
  for (let i = 0; i < 5; i++) assert.equal((await call("POST", "/api/staff/login", { password: "wrong-wrong-wrong" })).status, 401);
  assert.equal((await call("POST", "/api/staff/login", { password: SHOP.password })).status, 429, "right password still locked");
  assert.equal((await call("POST", "/api/staff/login", { password: SHOP.password }, { ip: "2.2.2.2" })).status, 200, "other phone fine");
  clock += 16 * 60 * 1000;
  assert.equal((await call("POST", "/api/staff/login", { password: SHOP.password })).status, 200);
});

test("old 6-digit PIN still logs in but is flagged weak; new password can't be short", async () => {
  const staff = await setup();
  assert.equal((await call("POST", "/api/staff/login", { password: SHOP.password })).data.weak, false);
  // Simulate a café set up before passwords: store a PIN hash directly
  const legacy = await hashPin("246810");
  await env.DB.prepare("UPDATE settings SET v = ? WHERE k = 'pin_salt'").bind(legacy.salt).run();
  await env.DB.prepare("UPDATE settings SET v = ? WHERE k = 'pin_hash'").bind(legacy.hash).run();
  const old = await call("POST", "/api/staff/login", { pin: "246810" }); // old field name too
  assert.equal(old.status, 200);
  assert.equal(old.data.weak, true);
  const tooShort = await call("POST", "/api/staff/settings", { currentPassword: "246810", newPassword: "135791" }, { token: staff });
  assert.equal(tooShort.status, 400);
  const fixed = await call("POST", "/api/staff/settings", { currentPassword: "246810", newPassword: "teapot-violet-stairs" }, { token: staff });
  assert.equal(fixed.status, 200);
  assert.equal((await call("POST", "/api/staff/login", { password: "teapot-violet-stairs" })).data.weak, false);
});

test("many addresses guessing can't lock staff out easily (everyone-lockout set high)", async () => {
  await setup();
  for (let ip = 1; ip <= 30; ip++) {
    for (let i = 0; i < 5; i++) await call("POST", "/api/staff/login", { password: "guess-" + i }, { ip: `10.0.0.${ip}` });
  }
  assert.equal((await call("POST", "/api/staff/login", { password: SHOP.password }, { ip: "192.0.2.1" })).status, 200, "150 wrong guesses don't lock staff out");
  for (let ip = 31; ip <= 40; ip++) {
    for (let i = 0; i < 5; i++) await call("POST", "/api/staff/login", { password: "guess-" + i }, { ip: `10.0.0.${ip}` });
  }
  assert.equal((await call("POST", "/api/staff/login", { password: SHOP.password }, { ip: "192.0.2.2" })).status, 429, "200 wrong guesses do");
});

test("forgotten password: reset command sets a new one, logs phones out, clears lockout", async () => {
  const staff = await setup();
  for (let i = 0; i < 5; i++) await call("POST", "/api/staff/login", { password: "forgot-it-oops" });
  assert.equal((await call("POST", "/api/staff/login", { password: SHOP.password })).status, 429, "locked out");
  assert.ok(checkPassword("short"), "short password refused by the script too");
  assert.equal(checkPassword("teapot-violet-stairs"), null);
  await env.DB.batch((await resetSQL("teapot-violet-stairs", clock)).map((q) => env.DB.prepare(q)));
  assert.equal((await call("POST", "/api/staff/cards", {}, { token: staff })).status, 401, "old sessions logged out");
  assert.equal((await call("POST", "/api/staff/login", { password: SHOP.password })).status, 401, "old password gone");
  const r = await call("POST", "/api/staff/login", { password: "teapot-violet-stairs" });
  assert.equal(r.status, 200);
  const log = await call("GET", "/api/staff/activity", undefined, { token: r.data.token });
  assert.equal(log.data.events[0].kind, "password_reset");
});

test("force logout: button and owner command both log every phone out, password unchanged", async () => {
  const a = await setup();
  const b = (await call("POST", "/api/staff/login", { password: SHOP.password }, { ip: "4.4.4.4" })).data.token;
  assert.equal((await call("POST", "/api/staff/logout-all", {})).status, 401, "must be logged in");
  assert.equal((await call("POST", "/api/staff/logout-all", {}, { token: a })).status, 200);
  for (const tok of [a, b]) assert.equal((await call("POST", "/api/staff/cards", {}, { token: tok })).status, 401);
  const c = (await call("POST", "/api/staff/login", { password: SHOP.password })).data.token;
  assert.equal((await call("POST", "/api/staff/cards", {}, { token: c })).status, 200, "same password still works");
  await env.DB.batch(logoutSQL(clock).map((q) => env.DB.prepare(q)));
  assert.equal((await call("POST", "/api/staff/cards", {}, { token: c })).status, 401, "owner command logs out too");
  const d = (await call("POST", "/api/staff/login", { password: SHOP.password })).data.token;
  const kinds = (await call("GET", "/api/staff/activity", undefined, { token: d })).data.events.map((e) => e.kind);
  assert.deepEqual(kinds.slice(0, 2), ["logged_out_all", "new_card"]);
  assert.ok(kinds.filter((k) => k === "logged_out_all").length === 2);
});

const PNG_1PX = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const b64 = (s) => Buffer.from(s).toString("base64");

test("logo: PNG accepted and served safely; SVG, fakes, oversize and wrong password refused; removable", async () => {
  const staff = await setup();
  const save = (extra) => call("POST", "/api/staff/settings", { currentPassword: SHOP.password, ...extra }, { token: staff });
  assert.equal((await call("GET", "/api/info")).data.logo, null);
  assert.equal((await save({ logo: b64('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>') })).status, 400, "SVG refused");
  assert.equal((await save({ logo: b64("<html><script>alert(1)</script>") })).status, 400, "HTML pretending to be a logo refused");
  assert.equal((await save({ logo: "data:image/png;base64," + b64("not really a png") })).status, 400, "claimed type ignored");
  assert.equal((await save({ logo: "A".repeat(500000) })).status, 400, "too big");
  assert.equal((await call("POST", "/api/staff/settings", { currentPassword: "wrong-wrong-wrong", logo: PNG_1PX }, { token: staff })).status, 401);
  const ok = await save({ logo: "data:image/png;base64," + PNG_1PX });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.logo, clock);
  const info = (await call("GET", "/api/info")).data;
  assert.equal(info.logo, clock);
  const res = await worker.fetch(new Request(`https://cafe.test/api/logo?v=${info.logo}`), env, {});
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/png");
  assert.match(res.headers.get("content-security-policy"), /sandbox/);
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.match(res.headers.get("cache-control"), /immutable/);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), Buffer.from(PNG_1PX, "base64"));
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20)]).toString("base64");
  clock += 1000;
  assert.equal((await save({ logo: jpeg })).data.logo, clock, "new version number, so phones fetch the new one");
  const again = await worker.fetch(new Request("https://cafe.test/api/logo"), env, {});
  assert.equal(again.headers.get("content-type"), "image/jpeg");
  assert.equal((await save({ removeLogo: true })).data.logo, null);
  assert.equal((await worker.fetch(new Request("https://cafe.test/api/logo"), env, {})).status, 404);
});

test("palette: background colour saved and validated, defaults for older set-ups", async () => {
  const staff = await setup();
  assert.equal((await call("GET", "/api/info")).data.bg, "#fbf7f1");
  const save = (extra) => call("POST", "/api/staff/settings", { currentPassword: SHOP.password, ...extra }, { token: staff });
  assert.equal((await save({ bg: "black" })).status, 400);
  assert.equal((await save({ bg: "#1f2a44", colour: "#f2c14e" })).data.bg, "#1f2a44");
  await env.DB.prepare("DELETE FROM settings WHERE k = 'bg'").run();
  assert.equal((await call("GET", "/api/info")).data.bg, "#fbf7f1", "café set up before palettes still works");
});

test("reset/logout commands find the right database (wrangler.toml, or --db for test cafés)", () => {
  assert.equal(databaseName(["node", "x"], 'name = "reward-card"\ndatabase_name = "reward-card"\n'), "reward-card");
  assert.equal(databaseName(["node", "x", "--db=reward-card-grind"]), "reward-card-grind");
  assert.throws(() => databaseName(["node", "x", "--db=bad name; drop"]), /doesn't look like/);
});

test("daily limit: setting is validated and off by default", async () => {
  const staff = await setup();
  assert.equal((await call("GET", "/api/info")).data.dailyCap, 0);
  const save = (extra) => call("POST", "/api/staff/settings", { currentPassword: SHOP.password, ...extra }, { token: staff });
  for (const bad of [-1, 31, 1.5, "lots"]) assert.equal((await save({ dailyCap: bad })).status, 400, `dailyCap=${bad}`);
  assert.equal((await save({ dailyCap: 1 })).data.dailyCap, 1);
  assert.equal((await save({ dailyCap: "" })).data.dailyCap, 0, "blank means no limit");
});

test("daily limit of 1: second stamp in 24 hours refused, code not used up, staff told why", async () => {
  const staff = await setup();
  await call("POST", "/api/staff/settings", { currentPassword: SHOP.password, dailyCap: 1 }, { token: staff });
  const a = await newCard(staff);
  const b = await newCard(staff);
  assert.equal((await call("POST", "/api/claim", { card: a.id, token: await code(staff, "stamp", 1) })).status, 200);

  clock += 23 * 3600 * 1000; // 23 hours later: still inside the rolling 24 hours
  const second = await code(staff, "stamp", 1);
  const refused = await call("POST", "/api/claim", { card: a.id, token: second });
  assert.equal(refused.status, 409);
  assert.equal(refused.data.code, "daily_limit");
  assert.match(refused.data.error, /Nothing was added/);
  assert.equal((await call("POST", "/api/card", { id: a.id })).data.stamps, 1);
  const status = await call("GET", `/api/staff/codes/${second}`, undefined, { token: staff });
  assert.equal(status.data.status, "refused");
  assert.equal(status.data.result.used, 1);
  assert.equal(status.data.result.cap, 1);
  // The code wasn't used up: another customer can still have it
  assert.equal((await call("POST", "/api/claim", { card: b.id, token: second })).status, 200);
  assert.equal((await call("GET", `/api/staff/codes/${second}`, undefined, { token: staff })).data.status, "used");

  clock += 1 * 3600 * 1000 + 1; // just over 24 hours after the first stamp
  assert.equal((await call("POST", "/api/claim", { card: a.id, token: await code(staff, "stamp", 1) })).status, 200);
  assert.equal((await call("POST", "/api/card", { id: a.id })).data.stamps, 2);
});

test("daily limit is rolling 24 hours, not 'per calendar day' (23:59 then 00:01 doesn't sneak through)", async () => {
  const staff = await setup();
  await call("POST", "/api/staff/settings", { currentPassword: SHOP.password, dailyCap: 1 }, { token: staff });
  const a = await newCard(staff);
  clock = Date.UTC(2027, 0, 1, 23, 59);
  assert.equal((await call("POST", "/api/claim", { card: a.id, token: await code(staff, "stamp", 1) })).status, 200);
  clock = Date.UTC(2027, 0, 2, 0, 1);
  assert.equal((await call("POST", "/api/claim", { card: a.id, token: await code(staff, "stamp", 1) })).data.code, "daily_limit");
});

test("daily limit: a code worth more than the limit allows is refused; redeem and staff 'Add 1' unaffected", async () => {
  const staff = await setup();
  await call("POST", "/api/staff/settings", { currentPassword: SHOP.password, dailyCap: 2 }, { token: staff });
  const a = await newCard(staff, 10);
  const r = await call("POST", "/api/claim", { card: a.id, token: await code(staff, "stamp", 3) });
  assert.equal(r.data.code, "daily_limit");
  assert.match(r.data.error, /can get 2 more/);
  assert.equal((await call("POST", "/api/claim", { card: a.id, token: await code(staff, "redeem") })).status, 200, "free reward still works");
  assert.equal((await call("POST", `/api/staff/cards/${a.short}/adjust`, { delta: 1 }, { token: staff })).status, 200, "staff override");
});

test("daily limit: stamps are still logged in Today, and two cards don't share a limit", async () => {
  const staff = await setup();
  await call("POST", "/api/staff/settings", { currentPassword: SHOP.password, dailyCap: 1 }, { token: staff });
  const a = await newCard(staff);
  const b = await newCard(staff);
  await call("POST", "/api/claim", { card: a.id, token: await code(staff, "stamp", 1) });
  assert.equal((await call("POST", "/api/claim", { card: b.id, token: await code(staff, "stamp", 1) })).status, 200);
  const log = await call("GET", "/api/staff/activity", undefined, { token: staff });
  assert.equal(log.data.last24h.stamps, 2);
  assert.deepEqual(log.data.events.slice(0, 2).map((e) => e.kind), ["stamp", "stamp"]);
});

test("very long password attempts are refused without heavy hashing", async () => {
  await setup();
  const r = await call("POST", "/api/staff/login", { password: "x".repeat(5000) });
  assert.equal(r.status, 401);
});

test("join: new card shows 0 stamps, or carries paper-card stamps across", async () => {
  const staff = await setup();
  const c = await newCard(staff);
  assert.match(c.short, /^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
  assert.equal(c.id.length, 22);
  const view = await call("POST", "/api/card", { id: c.id });
  assert.equal(view.data.stamps, 0);
  assert.equal(view.data.needed, 10);
  const c2 = await newCard(staff, 4);
  assert.equal((await call("POST", "/api/card", { id: c2.id })).data.stamps, 4);
  assert.equal((await call("POST", "/api/card", { id: "nope" })).status, 404);
});

test("stamp code adds the chosen number of stamps, once only", async () => {
  const staff = await setup();
  const a = await newCard(staff);
  const b = await newCard(staff);
  const tok = await code(staff, "stamp", 3);
  const r = await call("POST", "/api/claim", { card: a.id, token: tok });
  assert.equal(r.status, 200);
  assert.equal(r.data.added, 3);
  assert.equal(r.data.card.stamps, 3);

  // Same phone scans again: same answer, no extra stamps
  const again = await call("POST", "/api/claim", { card: a.id, token: tok });
  assert.equal(again.status, 200);
  assert.equal(again.data.repeat, true);
  assert.equal((await call("POST", "/api/card", { id: a.id })).data.stamps, 3);

  // A different card can't reuse it
  const other = await call("POST", "/api/claim", { card: b.id, token: tok });
  assert.equal(other.status, 409);
  assert.equal(other.data.code, "used");
  assert.equal((await call("POST", "/api/card", { id: b.id })).data.stamps, 0);
});

test("vendor screen sees the code get used", async () => {
  const staff = await setup();
  const a = await newCard(staff);
  const tok = await code(staff, "stamp", 2);
  assert.equal((await call("GET", `/api/staff/codes/${tok}`, undefined, { token: staff })).data.status, "waiting");
  await call("POST", "/api/claim", { card: a.id, token: tok });
  const s = await call("GET", `/api/staff/codes/${tok}`, undefined, { token: staff });
  assert.equal(s.data.status, "used");
  assert.equal(s.data.result.card.stamps, 2);
});

test("codes expire after 2 minutes", async () => {
  const staff = await setup();
  const a = await newCard(staff);
  const tok = await code(staff, "stamp", 1);
  clock += 2 * 60 * 1000 + 1;
  const r = await call("POST", "/api/claim", { card: a.id, token: tok });
  assert.equal(r.status, 410);
  assert.equal((await call("GET", `/api/staff/codes/${tok}`, undefined, { token: staff })).data.status, "expired");
});

test("stamp count is validated", async () => {
  const staff = await setup();
  for (const n of [0, -1, 21, 2.5, "x"]) {
    assert.equal((await call("POST", "/api/staff/codes", { kind: "stamp", n }, { token: staff })).status, 400, `n=${n}`);
  }
});

test("redeem: refused below 10 without burning the code, then clears 10 and keeps extras", async () => {
  const staff = await setup();
  const a = await newCard(staff, 9);
  const red = await code(staff, "redeem");
  const early = await call("POST", "/api/claim", { card: a.id, token: red });
  assert.equal(early.status, 409);
  assert.equal(early.data.code, "not_enough");
  assert.match(early.data.error, /9 of 10/);

  await call("POST", "/api/claim", { card: a.id, token: await code(staff, "stamp", 3) }); // 12
  const ok = await call("POST", "/api/claim", { card: a.id, token: red });               // same code still valid
  assert.equal(ok.status, 200);
  assert.equal(ok.data.kind, "redeem");
  assert.equal(ok.data.card.stamps, 2);
  assert.equal(ok.data.card.redeemed, 1);
  assert.equal((await call("POST", "/api/claim", { card: a.id, token: red })).data.repeat, true);
  assert.equal((await call("POST", "/api/card", { id: a.id })).data.stamps, 2);
});

test("saved-up stamps: 35 stamps gives 3 free ones, each redeem takes only 10", async () => {
  const staff = await setup();
  const a = await newCard(staff, 35);
  const left = [];
  for (let i = 0; i < 3; i++) {
    const r = await call("POST", "/api/claim", { card: a.id, token: await code(staff, "redeem") });
    assert.equal(r.status, 200);
    left.push(r.data.card.stamps);
  }
  assert.deepEqual(left, [25, 15, 5]);
  const fourth = await call("POST", "/api/claim", { card: a.id, token: await code(staff, "redeem") });
  assert.equal(fourth.data.code, "not_enough");
  assert.equal((await call("POST", "/api/card", { id: a.id })).data.redeemed, 3);
});

test("concurrent scans of one code: exactly one card wins", async () => {
  const staff = await setup();
  const cards = await Promise.all([1, 2, 3, 4, 5].map(() => newCard(staff)));
  const tok = await code(staff, "stamp", 5);
  const results = await Promise.all(cards.map((c) => call("POST", "/api/claim", { card: c.id, token: tok })));
  assert.equal(results.filter((r) => r.status === 200).length, 1);
  const totals = await Promise.all(cards.map((c) => call("POST", "/api/card", { id: c.id })));
  assert.equal(totals.reduce((s, r) => s + r.data.stamps, 0), 5);
});

test("lookup by short code, tolerant of case, spaces and dashes", async () => {
  const staff = await setup();
  const a = await newCard(staff, 2);
  const messy = " " + a.short.toLowerCase().replace("-", " ") + " ";
  const r = await call("GET", `/api/staff/cards/${encodeURIComponent(messy)}`, undefined, { token: staff });
  assert.equal(r.status, 200);
  assert.equal(r.data.id, a.id);
  assert.equal(r.data.stamps, 2);
  assert.equal((await call("GET", "/api/staff/cards/ABCD", undefined, { token: staff })).status, 400);
  assert.equal((await call("GET", "/api/staff/cards/2222-2222", undefined, { token: staff })).status, 404);
});

test("replace card: stamps move to a new card, old one stops working", async () => {
  const staff = await setup();
  const old = await newCard(staff, 6);
  const r = await call("POST", `/api/staff/cards/${old.short}/replace`, {}, { token: staff });
  assert.equal(r.status, 200);
  assert.notEqual(r.data.id, old.id);
  assert.equal(r.data.stamps, 6);
  const oldView = await call("POST", "/api/card", { id: old.id });
  assert.equal(oldView.data.status, "replaced");
  const claim = await call("POST", "/api/claim", { card: old.id, token: await code(staff, "stamp", 1) });
  assert.equal(claim.data.code, "replaced");
  assert.equal((await call("POST", `/api/staff/cards/${old.short}/replace`, {}, { token: staff })).status, 409);
  const look = await call("GET", `/api/staff/cards/${old.short}`, undefined, { token: staff });
  assert.equal(look.data.id, null, "replaced card's secret is not handed out again");
});

test("delete: card is gone, phone is told, cookie cleared, log kept", async () => {
  const staff = await setup();
  const a = await newCard(staff, 4);
  assert.equal((await call("DELETE", `/api/staff/cards/${a.short}`)).status, 401, "staff only");
  const r = await call("DELETE", `/api/staff/cards/${a.short}`, undefined, { token: staff });
  assert.equal(r.status, 200);
  assert.equal(r.data.stamps, 4);
  const view = await call("POST", "/api/card", { id: a.id });
  assert.equal(view.status, 404);
  assert.equal(view.data.code, "no_card");
  assert.match(view.headers.get("set-cookie"), /Max-Age=0/);
  const claim = await call("POST", "/api/claim", { card: a.id, token: await code(staff, "stamp", 1) });
  assert.equal(claim.data.code, "no_card");
  assert.equal((await call("GET", `/api/staff/cards/${a.short}`, undefined, { token: staff })).status, 404);
  assert.equal((await call("DELETE", `/api/staff/cards/${a.short}`, undefined, { token: staff })).status, 404);
  const { results } = await env.DB.prepare("SELECT COUNT(*) AS c FROM cards").all();
  assert.equal(results[0].c, 0, "row really removed");
  const log = await call("GET", "/api/staff/activity", undefined, { token: staff });
  assert.equal(log.data.events[0].kind, "deleted");
  assert.equal(log.data.activeCards, 0);
});

test("adjust: staff can fix a mistake but not go below zero", async () => {
  const staff = await setup();
  const a = await newCard(staff, 3);
  assert.equal((await call("POST", `/api/staff/cards/${a.short}/adjust`, { delta: -1 }, { token: staff })).data.stamps, 2);
  assert.equal((await call("POST", `/api/staff/cards/${a.short}/adjust`, { delta: -5 }, { token: staff })).status, 409);
});

test("changing the password logs out other phones and the old one stops working", async () => {
  const staff = await setup();
  const other = (await call("POST", "/api/staff/login", { password: SHOP.password }, { ip: "3.3.3.3" })).data.token;
  assert.equal((await call("POST", "/api/staff/settings", { currentPassword: "not-the-right-one", newPassword: "teapot-violet-stairs" }, { token: staff })).status, 401);
  const r = await call("POST", "/api/staff/settings", { currentPassword: SHOP.password, newPassword: "teapot-violet-stairs", reward: "breakfast", needed: 6 }, { token: staff });
  assert.equal(r.status, 200);
  assert.equal(r.data.reward, "breakfast");
  assert.equal(r.data.needed, 6);
  assert.equal((await call("POST", "/api/staff/cards", {}, { token: other })).status, 401);
  assert.equal((await call("POST", "/api/staff/cards", {}, { token: r.data.token })).status, 200);
  assert.equal((await call("POST", "/api/staff/login", { password: SHOP.password })).status, 401);
  assert.equal((await call("POST", "/api/staff/login", { password: "teapot-violet-stairs" })).status, 200);
});

test("activity log and daily totals", async () => {
  const staff = await setup();
  const a = await newCard(staff, 8);
  await call("POST", "/api/claim", { card: a.id, token: await code(staff, "stamp", 2) });
  await call("POST", "/api/claim", { card: a.id, token: await code(staff, "redeem") });
  const r = await call("GET", "/api/staff/activity", undefined, { token: staff });
  assert.equal(r.data.activeCards, 1);
  assert.deepEqual(r.data.last24h, { stamps: 2, redeemed: 1, joined: 1 });
  assert.deepEqual(r.data.events.slice(0, 3).map((e) => e.kind), ["redeem", "stamp", "new_card"]);
});

test("no personal data stored: login lockout keeps a hash, not the IP", async () => {
  await setup();
  await call("POST", "/api/staff/login", { password: "wrong-wrong-wrong" }, { ip: "203.0.113.9" });
  const { results } = await env.DB.prepare("SELECT k FROM login_fail").all();
  assert.ok(results.length > 0);
  for (const r of results) assert.ok(!r.k.includes("203.0.113.9"));
});

test("card cookie: set on viewing, works without a stored ID, HttpOnly", async () => {
  const staff = await setup();
  const a = await newCard(staff, 1);
  const r = await call("POST", "/api/card", { id: a.id });
  const cookie = r.headers.get("set-cookie");
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
  const pair = cookie.split(";")[0];
  const viaCookie = await worker.fetch(new Request("https://cafe.test/api/card", {
    method: "POST", headers: { cookie: pair, "content-type": "application/json" }, body: "{}" }), env, {});
  assert.equal((await viaCookie.json()).stamps, 1);
  const tok = await code(staff, "stamp", 2);
  const claim = await worker.fetch(new Request("https://cafe.test/api/claim", {
    method: "POST", headers: { cookie: pair, "content-type": "application/json" }, body: JSON.stringify({ token: tok }) }), env, {});
  assert.equal((await claim.json()).card.stamps, 3);
});

test("API responses are not cached and garbage input is handled", async () => {
  await setup();
  const r = await call("GET", "/api/info");
  assert.equal(r.headers.get("cache-control"), "no-store");
  const bad = await worker.fetch(new Request("https://cafe.test/api/claim", { method: "POST", body: "{not json" }), env, {});
  assert.equal(bad.status, 400);
  assert.equal((await call("GET", "/api/nope")).status, 404);
});
