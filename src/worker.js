// Cuppa Card: Cloudflare Worker API. Static pages in /public are served by Workers Static Assets;
// everything under /api/ lands here. Storage is Cloudflare D1 (SQLite), bound as env.DB.

import { SCHEMA } from "./schema.js";
import {
  randomId, randomShortCode, normaliseShortCode, formatShortCode,
  hashPin, timingSafeEqual, signSession, verifySession, b64url,
} from "./lib.js";

const TOKEN_TTL_MS = 2 * 60 * 1000;          // stamp/redeem codes live 2 minutes
const SESSION_TTL_MS = 30 * 24 * 3600 * 1000; // staff phone stays logged in 30 days
const LOCK_AFTER = 5;                         // wrong PINs from one address before lockout
const GLOBAL_LOCK_AFTER = 50;                 // wrong PINs from everywhere before lockout
const LOCK_MS = 15 * 60 * 1000;
const MAX_STAMPS_PER_CODE = 20;

let schemaReady = false;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) {
      return env.ASSETS ? env.ASSETS.fetch(request) : new Response("Not found", { status: 404 });
    }
    try {
      await ensureSchema(env.DB);
      return await route(request, env, url);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message, code: err.code }, err.status);
      console.error(err);
      return json({ error: "Something went wrong. Please try again." }, 500);
    }
  },
};

class HttpError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...extra,
    },
  });
}

// The card ID also lives in an HttpOnly cookie. Safari can clear a site's localStorage after
// 7 days without a visit; a server-set cookie survives that, so fortnightly regulars keep their card.
const COOKIE = "cuppa_card";
function cardCookie(id, url) {
  const secure = url.protocol === "https:" ? "; Secure" : "";
  return `${COOKIE}=${id}; Path=/api; Max-Age=34560000; HttpOnly; SameSite=Lax${secure}`;
}
function cookieCard(request) {
  const m = (request.headers.get("cookie") || "").match(/(?:^|;\s*)cuppa_card=([A-Za-z0-9_-]{22})/);
  return m ? m[1] : "";
}

async function ensureSchema(db) {
  if (schemaReady) return;
  await db.batch(SCHEMA.map((s) => db.prepare(s)));
  schemaReady = true;
}

export function _resetForTests() { schemaReady = false; }

const now = (env) => (env.__now ? env.__now() : Date.now());

async function body(request) {
  try { return await request.json(); } catch { throw new HttpError(400, "Bad request"); }
}

async function getSettings(db) {
  const { results } = await db.prepare("SELECT k, v FROM settings").all();
  if (!results.length) return null;
  const s = Object.fromEntries(results.map((r) => [r.k, r.v]));
  s.needed = Number(s.needed);
  return s;
}

async function putSettings(db, obj) {
  await db.batch(Object.entries(obj).map(([k, v]) =>
    db.prepare("INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(k, String(v))));
}

function publicSettings(s) {
  return { configured: true, name: s.name, reward: s.reward, needed: s.needed, colour: s.colour };
}

function validateShopFields(b, partial = false) {
  const out = {};
  if (!partial || b.name !== undefined) {
    const name = String(b.name || "").trim();
    if (name.length < 1 || name.length > 60) throw new HttpError(400, "Café name should be 1 to 60 characters.");
    out.name = name;
  }
  if (!partial || b.reward !== undefined) {
    const reward = String(b.reward || "").trim();
    if (reward.length < 1 || reward.length > 40) throw new HttpError(400, "Reward should be 1 to 40 characters, e.g. coffee.");
    out.reward = reward;
  }
  if (!partial || b.needed !== undefined) {
    const needed = Number(b.needed);
    if (!Number.isInteger(needed) || needed < 2 || needed > 30) throw new HttpError(400, "Stamps needed should be a whole number from 2 to 30.");
    out.needed = needed;
  }
  if (!partial || b.colour !== undefined) {
    const colour = String(b.colour || "#6b4226");
    if (!/^#[0-9a-fA-F]{6}$/.test(colour)) throw new HttpError(400, "Colour should look like #6b4226.");
    out.colour = colour;
  }
  return out;
}

function validatePin(pin) {
  const p = String(pin || "");
  if (!/^\d{6,12}$/.test(p)) throw new HttpError(400, "The staff PIN must be 6 to 12 digits.");
  return p;
}

async function issueSession(settings, env) {
  return signSession(settings.session_key, { role: "staff", exp: now(env) + SESSION_TTL_MS });
}

async function requireStaff(request, env, settings) {
  if (!settings) throw new HttpError(409, "This café has not been set up yet.", "not_configured");
  const auth = request.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const ok = await verifySession(settings.session_key, token, now(env));
  if (!ok) throw new HttpError(401, "Please log in with the staff PIN.", "login");
}

async function clientKey(request) {
  const ip = request.headers.get("cf-connecting-ip") || "local";
  // Store a hash, never the address itself.
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("cuppa:" + ip));
  return "ip:" + b64url(new Uint8Array(digest)).slice(0, 16);
}

async function checkLock(db, key, limit, t) {
  const row = await db.prepare("SELECT count, until FROM login_fail WHERE k = ?").bind(key).first();
  return row && row.until > t && row.count >= limit;
}

async function recordFail(db, key, t) {
  await db.prepare(`INSERT INTO login_fail (k, count, until) VALUES (?, 1, ?)
    ON CONFLICT(k) DO UPDATE SET count = CASE WHEN until > ? THEN count + 1 ELSE 1 END, until = ?`)
    .bind(key, t + LOCK_MS, t, t + LOCK_MS).run();
}

async function logEvent(db, t, kind, short, n, after) {
  await db.prepare("INSERT INTO events (at, kind, card_short, n, stamps_after) VALUES (?, ?, ?, ?, ?)")
    .bind(t, kind, short, n, after).run();
}

function cardView(card, settings) {
  return {
    short: formatShortCode(card.short),
    stamps: card.stamps,
    needed: settings.needed,
    reward: settings.reward,
    name: settings.name,
    colour: settings.colour,
    status: card.status,
    redeemed: card.redeemed,
  };
}

async function findByShort(db, input) {
  const short = normaliseShortCode(input);
  if (!short) throw new HttpError(400, "That code doesn't look right. It's 8 letters and numbers, like K7QM-4TXP.");
  const card = await db.prepare("SELECT * FROM cards WHERE short = ?").bind(short).first();
  if (!card) throw new HttpError(404, "No card found with that code.");
  return card;
}

async function newCard(db, t, stamps, note) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const id = randomId();
    const short = randomShortCode();
    try {
      await db.prepare("INSERT INTO cards (id, short, stamps, total_stamps, created, note) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(id, short, stamps, stamps, t, note).run();
      return { id, short, stamps };
    } catch (e) {
      if (!String(e.message || e).includes("UNIQUE")) throw e;
    }
  }
  throw new HttpError(500, "Could not create a card, please try again.");
}

async function route(request, env, url) {
  const db = env.DB;
  const t = now(env);
  const path = url.pathname;
  const method = request.method;
  const settings = await getSettings(db);

  // ---------- Public ----------
  if (path === "/api/info" && method === "GET") {
    return json(settings ? publicSettings(settings) : { configured: false, setupCodeRequired: !!env.SETUP_CODE });
  }

  if (path === "/api/setup" && method === "POST") {
    if (settings) throw new HttpError(409, "This café is already set up.", "already_configured");
    const b = await body(request);
    if (env.SETUP_CODE && !timingSafeEqual(String(b.setupCode || ""), String(env.SETUP_CODE))) {
      throw new HttpError(403, "The setup code is wrong.");
    }
    const shop = validateShopFields(b);
    const pin = validatePin(b.pin);
    const { salt, hash } = await hashPin(pin);
    const session_key = randomId() + randomId();
    // One transaction. If two people set up at the same moment, the second fails on the primary key.
    const values = { session_key, ...shop, pin_salt: salt, pin_hash: hash };
    try {
      await db.batch(Object.entries(values).map(([k, v]) =>
        db.prepare("INSERT INTO settings (k, v) VALUES (?, ?)").bind(k, String(v))));
    } catch (e) {
      if (String(e.message || e).includes("UNIQUE")) throw new HttpError(409, "This café is already set up.", "already_configured");
      throw e;
    }
    await logEvent(db, t, "setup", null, null, null);
    const s = await getSettings(db);
    return json({ token: await issueSession(s, env), ...publicSettings(s) });
  }

  if (path === "/api/card" && method === "POST") {
    if (!settings) throw new HttpError(409, "This café has not been set up yet.", "not_configured");
    const b = await body(request);
    const id = String(b.id || cookieCard(request));
    const card = id ? await db.prepare("SELECT * FROM cards WHERE id = ?").bind(id).first() : null;
    if (!card) throw new HttpError(404, "We couldn't find a card on this phone. Please ask at the till.", "no_card");
    await db.prepare("UPDATE cards SET last_seen = ? WHERE id = ?").bind(t, card.id).run();
    return json({ id: card.id, ...cardView(card, settings) }, 200, { "set-cookie": cardCookie(card.id, url) });
  }

  if (path === "/api/claim" && method === "POST") {
    if (!settings) throw new HttpError(409, "This café has not been set up yet.", "not_configured");
    const b = await body(request);
    const cardId = String(b.card || cookieCard(request));
    const card = cardId ? await db.prepare("SELECT * FROM cards WHERE id = ?").bind(cardId).first() : null;
    if (!card) throw new HttpError(404, "There's no loyalty card on this phone yet. Please ask at the till.", "no_card");
    if (card.status !== "active") throw new HttpError(409, "This card has been replaced. Please ask at the till.", "replaced");
    const tok = await db.prepare("SELECT * FROM tokens WHERE id = ?").bind(String(b.token || "")).first();
    if (!tok) throw new HttpError(404, "That code wasn't recognised. Please ask for a new one.", "bad_token");
    if (tok.used_at) {
      // Same phone scanning twice (or refreshing): show the same result, change nothing.
      if (tok.card_short === card.short && tok.result) return json({ ...JSON.parse(tok.result), repeat: true });
      throw new HttpError(409, "That code has already been used. Please ask for a new one.", "used");
    }
    if (tok.expires < t) throw new HttpError(410, "That code has run out. Please ask for a new one.", "expired");
    if (tok.kind === "redeem" && card.stamps < settings.needed) {
      throw new HttpError(409, `Not quite yet: you have ${card.stamps} of ${settings.needed} stamps.`, "not_enough");
    }

    const claimed = await db.prepare("UPDATE tokens SET used_at = ?, card_short = ? WHERE id = ? AND used_at IS NULL AND expires >= ?")
      .bind(t, card.short, tok.id, t).run();
    if (claimed.meta.changes !== 1) throw new HttpError(409, "That code has already been used. Please ask for a new one.", "used");

    if (tok.kind === "stamp") {
      await db.prepare("UPDATE cards SET stamps = stamps + ?, total_stamps = total_stamps + ?, last_seen = ? WHERE id = ?")
        .bind(tok.n, tok.n, t, card.id).run();
    } else {
      const r = await db.prepare("UPDATE cards SET stamps = stamps - ?, redeemed = redeemed + 1, last_seen = ? WHERE id = ? AND stamps >= ?")
        .bind(settings.needed, t, card.id, settings.needed).run();
      if (r.meta.changes !== 1) {
        await db.prepare("UPDATE tokens SET used_at = NULL, card_short = NULL WHERE id = ?").bind(tok.id).run();
        throw new HttpError(409, "Not enough stamps yet.", "not_enough");
      }
    }
    const after = await db.prepare("SELECT * FROM cards WHERE id = ?").bind(card.id).first();
    const result = {
      kind: tok.kind,
      added: tok.kind === "stamp" ? tok.n : 0,
      card: cardView(after, settings),
    };
    await db.prepare("UPDATE tokens SET result = ? WHERE id = ?").bind(JSON.stringify(result), tok.id).run();
    await logEvent(db, t, tok.kind, card.short, tok.kind === "stamp" ? tok.n : settings.needed, after.stamps);
    return json(result);
  }

  if (path === "/api/staff/login" && method === "POST") {
    if (!settings) throw new HttpError(409, "This café has not been set up yet.", "not_configured");
    const key = await clientKey(request);
    if (await checkLock(db, key, LOCK_AFTER, t) || await checkLock(db, "global", GLOBAL_LOCK_AFTER, t)) {
      throw new HttpError(429, "Too many wrong PINs. Please wait 15 minutes and try again.", "locked");
    }
    const b = await body(request);
    const { hash } = await hashPin(String(b.pin || ""), settings.pin_salt);
    if (!timingSafeEqual(hash, settings.pin_hash)) {
      await recordFail(db, key, t);
      await recordFail(db, "global", t);
      throw new HttpError(401, "That PIN isn't right.", "bad_pin");
    }
    await db.prepare("DELETE FROM login_fail WHERE k = ?").bind(key).run();
    return json({ token: await issueSession(settings, env) });
  }

  // ---------- Staff only ----------
  if (path.startsWith("/api/staff/")) {
    await requireStaff(request, env, settings);

    if (path === "/api/staff/cards" && method === "POST") {
      const b = await body(request);
      const start = Number(b.startStamps || 0);
      if (!Number.isInteger(start) || start < 0 || start > 50) throw new HttpError(400, "Starting stamps should be 0 to 50.");
      const note = b.note ? String(b.note).trim().slice(0, 40) : null;
      const c = await newCard(db, t, start, note);
      await logEvent(db, t, "new_card", c.short, start, start);
      return json({ id: c.id, short: formatShortCode(c.short), stamps: c.stamps });
    }

    let m = path.match(/^\/api\/staff\/cards\/([^/]+)$/);
    if (m && method === "GET") {
      const card = await findByShort(db, decodeURIComponent(m[1]));
      return json({ id: card.status === "active" ? card.id : null, note: card.note, created: card.created, last_seen: card.last_seen, ...cardView(card, settings) });
    }

    m = path.match(/^\/api\/staff\/cards\/([^/]+)\/replace$/);
    if (m && method === "POST") {
      const old = await findByShort(db, decodeURIComponent(m[1]));
      if (old.status !== "active") throw new HttpError(409, "That card has already been replaced.");
      const voided = await db.prepare("UPDATE cards SET status = 'replaced' WHERE id = ? AND status = 'active'").bind(old.id).run();
      if (voided.meta.changes !== 1) throw new HttpError(409, "That card has already been replaced.");
      const c = await newCard(db, t, old.stamps, old.note);
      await logEvent(db, t, "replaced", old.short, old.stamps, 0);
      await logEvent(db, t, "new_card", c.short, c.stamps, c.stamps);
      return json({ id: c.id, short: formatShortCode(c.short), stamps: c.stamps });
    }

    m = path.match(/^\/api\/staff\/cards\/([^/]+)\/adjust$/);
    if (m && method === "POST") {
      const card = await findByShort(db, decodeURIComponent(m[1]));
      if (card.status !== "active") throw new HttpError(409, "That card has been replaced.");
      const b = await body(request);
      const delta = Number(b.delta);
      if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 50) throw new HttpError(400, "Change should be a whole number, e.g. -1.");
      const r = await db.prepare("UPDATE cards SET stamps = stamps + ? WHERE id = ? AND stamps + ? >= 0").bind(delta, card.id, delta).run();
      if (r.meta.changes !== 1) throw new HttpError(409, "A card can't go below zero stamps.");
      const after = await db.prepare("SELECT * FROM cards WHERE id = ?").bind(card.id).first();
      await logEvent(db, t, "adjust", card.short, delta, after.stamps);
      return json(cardView(after, settings));
    }

    if (path === "/api/staff/codes" && method === "POST") {
      const b = await body(request);
      const kind = b.kind === "redeem" ? "redeem" : b.kind === "stamp" ? "stamp" : null;
      if (!kind) throw new HttpError(400, "Unknown code type.");
      const n = kind === "redeem" ? settings.needed : Number(b.n);
      if (!Number.isInteger(n) || n < 1 || n > MAX_STAMPS_PER_CODE) throw new HttpError(400, `Stamps should be 1 to ${MAX_STAMPS_PER_CODE}.`);
      const id = randomId();
      await db.prepare("INSERT INTO tokens (id, kind, n, created, expires) VALUES (?, ?, ?, ?, ?)")
        .bind(id, kind, n, t, t + TOKEN_TTL_MS).run();
      // Light housekeeping: forget codes that expired over a day ago.
      await db.prepare("DELETE FROM tokens WHERE expires < ?").bind(t - 24 * 3600 * 1000).run();
      return json({ token: id, kind, n, expires: t + TOKEN_TTL_MS });
    }

    m = path.match(/^\/api\/staff\/codes\/([A-Za-z0-9_-]+)$/);
    if (m && method === "GET") {
      const tok = await db.prepare("SELECT * FROM tokens WHERE id = ?").bind(m[1]).first();
      if (!tok) throw new HttpError(404, "Code not found.");
      const status = tok.used_at ? "used" : tok.expires < t ? "expired" : "waiting";
      return json({ status, kind: tok.kind, n: tok.n, expires: tok.expires, result: tok.result ? JSON.parse(tok.result) : null });
    }

    if (path === "/api/staff/activity" && method === "GET") {
      const since = t - 24 * 3600 * 1000;
      const { results } = await db.prepare("SELECT at, kind, card_short, n, stamps_after FROM events ORDER BY id DESC LIMIT 50").all();
      const cards = await db.prepare("SELECT COUNT(*) AS c FROM cards WHERE status = 'active'").first();
      const day = await db.prepare(`SELECT
          COALESCE(SUM(CASE WHEN kind = 'stamp' THEN n END), 0) AS stamps,
          COALESCE(SUM(CASE WHEN kind = 'redeem' THEN 1 END), 0) AS redeemed,
          COALESCE(SUM(CASE WHEN kind = 'new_card' THEN 1 END), 0) AS joined
        FROM events WHERE at >= ?`).bind(since).first();
      return json({
        activeCards: cards.c,
        last24h: day,
        events: results.map((e) => ({ ...e, card_short: e.card_short ? formatShortCode(e.card_short) : null })),
      });
    }

    if (path === "/api/staff/settings" && method === "POST") {
      const b = await body(request);
      const { hash } = await hashPin(String(b.currentPin || ""), settings.pin_salt);
      if (!timingSafeEqual(hash, settings.pin_hash)) throw new HttpError(401, "Current PIN isn't right.", "bad_pin");
      const changes = validateShopFields(b, true);
      if (b.newPin) {
        const p = validatePin(b.newPin);
        const h = await hashPin(p);
        changes.pin_salt = h.salt;
        changes.pin_hash = h.hash;
        changes.session_key = randomId() + randomId(); // logs every other phone out
      }
      await putSettings(db, changes);
      await logEvent(db, t, b.newPin ? "pin_changed" : "settings", null, null, null);
      const s = await getSettings(db);
      return json({ ...publicSettings(s), token: await issueSession(s, env) });
    }
  }

  throw new HttpError(404, "Not found");
}
