// API tests: run the real Worker against an in-memory SQLite D1 stand-in.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker, { _resetForTests } from "../src/worker.js";
import { createD1 } from "../dev/d1-shim.js";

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

const SHOP = { name: "Mock Café", reward: "coffee", needed: 10, colour: "#6b4226", pin: "246810" };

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
  assert.equal((await call("POST", "/api/staff/login", { pin: "123456" })).status, 409);
  assert.equal((await call("POST", "/api/card", { id: "x" })).status, 409);
});

test("setup validates input and can only happen once", async () => {
  assert.equal((await call("POST", "/api/setup", { ...SHOP, pin: "123" })).status, 400);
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
  const login = await call("POST", "/api/staff/login", { pin: SHOP.pin });
  assert.equal(login.status, 200);
  assert.equal((await call("POST", "/api/staff/cards", {}, { token: login.data.token })).status, 200);
});

test("sessions expire after 30 days", async () => {
  const staff = await setup();
  clock += 31 * 24 * 3600 * 1000;
  assert.equal((await call("POST", "/api/staff/cards", {}, { token: staff })).status, 401);
});

test("wrong PINs lock out that address after 5 tries, for 15 minutes", async () => {
  await setup();
  for (let i = 0; i < 5; i++) assert.equal((await call("POST", "/api/staff/login", { pin: "000000" })).status, 401);
  assert.equal((await call("POST", "/api/staff/login", { pin: SHOP.pin })).status, 429, "right PIN still locked");
  assert.equal((await call("POST", "/api/staff/login", { pin: SHOP.pin }, { ip: "2.2.2.2" })).status, 200, "other phone fine");
  clock += 16 * 60 * 1000;
  assert.equal((await call("POST", "/api/staff/login", { pin: SHOP.pin })).status, 200);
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

test("adjust: staff can fix a mistake but not go below zero", async () => {
  const staff = await setup();
  const a = await newCard(staff, 3);
  assert.equal((await call("POST", `/api/staff/cards/${a.short}/adjust`, { delta: -1 }, { token: staff })).data.stamps, 2);
  assert.equal((await call("POST", `/api/staff/cards/${a.short}/adjust`, { delta: -5 }, { token: staff })).status, 409);
});

test("changing the PIN logs out other phones and old PIN stops working", async () => {
  const staff = await setup();
  const other = (await call("POST", "/api/staff/login", { pin: SHOP.pin }, { ip: "3.3.3.3" })).data.token;
  assert.equal((await call("POST", "/api/staff/settings", { currentPin: "999999", newPin: "135791" }, { token: staff })).status, 401);
  const r = await call("POST", "/api/staff/settings", { currentPin: SHOP.pin, newPin: "135791", reward: "breakfast", needed: 6 }, { token: staff });
  assert.equal(r.status, 200);
  assert.equal(r.data.reward, "breakfast");
  assert.equal(r.data.needed, 6);
  assert.equal((await call("POST", "/api/staff/cards", {}, { token: other })).status, 401);
  assert.equal((await call("POST", "/api/staff/cards", {}, { token: r.data.token })).status, 200);
  assert.equal((await call("POST", "/api/staff/login", { pin: SHOP.pin })).status, 401);
  assert.equal((await call("POST", "/api/staff/login", { pin: "135791" })).status, 200);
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
  await call("POST", "/api/staff/login", { pin: "000000" }, { ip: "203.0.113.9" });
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
