// Reward Card: Cloudflare Worker API. Static pages in /public are served by Workers Static Assets;
// everything under /api/ lands here. Storage is Cloudflare D1 (SQLite), bound as env.DB.

import { SCHEMA } from "./schema.js";
import {
  randomId, randomShortCode, normaliseShortCode, formatShortCode,
  hashPin, timingSafeEqual, signSession, verifySession, b64url,
} from "./lib.js";

const TOKEN_TTL_MS = 2 * 60 * 1000;          // stamp/redeem codes live 2 minutes
const SESSION_TTL_MS = 30 * 24 * 3600 * 1000; // staff phone stays logged in 30 days
const LOCK_AFTER = 5;                         // wrong passwords from one address before lockout
// Wrong passwords from everywhere before everyone is locked out. Kept high: with a 10+ character
// password, guessing is hopeless anyway, and a low figure would let a stranger lock staff out on purpose.
const GLOBAL_LOCK_AFTER = 200;
const MIN_PASSWORD = 10;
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
const COOKIE = "reward_card";
function cardCookie(id, url) {
  const secure = url.protocol === "https:" ? "; Secure" : "";
  return `${COOKIE}=${id}; Path=/api; Max-Age=34560000; HttpOnly; SameSite=Lax${secure}`;
}
function cookieCard(request) {
  const m = (request.headers.get("cookie") || "").match(/(?:^|;\s*)reward_card=([A-Za-z0-9_-]{22})/);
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
  s.daily_cap = Number(s.daily_cap || 0);
  return s;
}

async function putSettings(db, obj) {
  await db.batch(Object.entries(obj).map(([k, v]) =>
    db.prepare("INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(k, String(v))));
}

const DEFAULT_BG = "#fbf7f1";
function publicSettings(s) {
  return {
    configured: true, name: s.name, reward: s.reward, needed: s.needed,
    colour: s.colour, bg: s.bg || DEFAULT_BG, logo: s.logo_v ? Number(s.logo_v) : null,
    dailyCap: s.daily_cap || 0,
  };
}

// ---- Logo ----
// Only PNG, JPEG and WebP, checked by their first bytes (never trust the claimed type).
// SVG is refused on purpose: an SVG file can carry script.
const MAX_LOGO_BYTES = 300 * 1024;
function sniffImage(bytes) {
  const b = (i) => bytes[i];
  if (b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47 && b(4) === 0x0d && b(5) === 0x0a && b(6) === 0x1a && b(7) === 0x0a) return "image/png";
  if (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return "image/jpeg";
  const ascii = (from, to) => String.fromCharCode(...bytes.slice(from, to));
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  return null;
}
function decodeLogo(data) {
  const s = String(data || "").replace(/^data:[^,]*,/, "");
  if (!s || s.length > Math.ceil(MAX_LOGO_BYTES / 3) * 4 + 4) throw new HttpError(400, "That logo is too big. Please use a picture under 300 KB.");
  let bytes;
  try { bytes = Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); } catch { throw new HttpError(400, "That logo couldn't be read."); }
  if (bytes.length > MAX_LOGO_BYTES) throw new HttpError(400, "That logo is too big. Please use a picture under 300 KB.");
  const type = sniffImage(bytes);
  if (!type) throw new HttpError(400, "The logo must be a PNG, JPEG or WebP picture.");
  return { type, base64: s };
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
  // Most stamps one card can receive in any rolling 24 hours (0 = no limit).
  // Rolling, not per calendar day, so 23:59 and 00:01 can't both count as "today".
  if (!partial || b.dailyCap !== undefined) {
    const raw = b.dailyCap;
    const cap = raw === undefined || raw === null || raw === "" ? 0 : Number(raw);
    if (!Number.isInteger(cap) || cap < 0 || cap > 30) throw new HttpError(400, "The daily limit should be a whole number from 1 to 30, or blank for no limit.");
    out.daily_cap = cap;
  }
  if (!partial || b.bg !== undefined) {
    const bg = String(b.bg || DEFAULT_BG);
    if (!/^#[0-9a-fA-F]{6}$/.test(bg)) throw new HttpError(400, "Background colour should look like #fbf7f1.");
    out.bg = bg;
  }
  if (!partial || b.colour !== undefined) {
    const colour = String(b.colour || "#6b4226");
    if (!/^#[0-9a-fA-F]{6}$/.test(colour)) throw new HttpError(400, "Colour should look like #6b4226.");
    out.colour = colour;
  }
  return out;
}

// Staff log in once a month per phone, so a proper password costs them almost nothing.
// Three random words (kettle-orange-bench) is easy to type and far beyond guessing range.
function validatePassword(pw) {
  const p = String(pw || "");
  if (p.length < MIN_PASSWORD || p.length > 128 || /^(.)\1*$/.test(p)) {
    throw new HttpError(400, `The staff password needs at least ${MIN_PASSWORD} characters. Three random words works well, like kettle-orange-bench.`);
  }
  return p;
}
// Older set-ups sent "pin"; accept either.
const pw = (b, k) => String(b[k] ?? b[k.replace("Password", "Pin").replace(/^password$/, "pin")] ?? "");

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
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("reward:" + ip));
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
  if (path === "/api/logo" && method === "GET") {
    const row = await db.prepare("SELECT type, data FROM logo WHERE id = 1").first();
    if (!row) return new Response("No logo", { status: 404, headers: { "cache-control": "no-store" } });
    return new Response(Uint8Array.from(atob(row.data), (c) => c.charCodeAt(0)), {
      headers: {
        "content-type": row.type,
        // The page asks for /api/logo?v=<version>, so a new logo is a new address: cache hard.
        "cache-control": "public, max-age=31536000, immutable",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
        "content-disposition": "inline",
      },
    });
  }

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
    const { salt, hash } = await hashPin(validatePassword(pw(b, "password")));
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
    if (!card) {
      // Card deleted (or never existed): also clear the backup cookie so the phone starts fresh.
      return json({ error: "We couldn't find a card on this phone. Please ask at the till.", code: "no_card" }, 404,
        { "set-cookie": `${COOKIE}=; Path=/api; Max-Age=0; HttpOnly; SameSite=Lax` });
    }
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

    // Daily limit: refuse (without using up the code) if this would take the card over it.
    const cap = settings.daily_cap;
    const windowStart = t - 24 * 3600 * 1000;
    const refuse = async (used) => {
      // Let the staff phone see why nothing happened. The code stays valid for anyone else.
      await db.prepare("UPDATE tokens SET result = ? WHERE id = ? AND used_at IS NULL")
        .bind(JSON.stringify({ refused: "daily_limit", card: formatShortCode(card.short), used, cap }), tok.id).run();
      const left = Math.max(cap - used, 0);
      throw new HttpError(409, left === 0
        ? `This card can get ${cap} stamp${cap === 1 ? "" : "s"} in 24 hours and has had ${used === 1 ? "it" : "them"}. Nothing was added. See you next time!`
        : `That's more stamps than this card can have today: it can get ${left} more in the next 24 hours. Nothing was added.`, "daily_limit");
    };
    const stampsInWindow = async () => (await db.prepare(
      "SELECT COALESCE(SUM(n), 0) AS used FROM events WHERE card_short = ? AND kind = 'stamp' AND at > ?")
      .bind(card.short, windowStart).first()).used;
    if (tok.kind === "stamp" && cap > 0) {
      const used = await stampsInWindow();
      if (used + tok.n > cap) await refuse(used);
    }

    const claimed = await db.prepare("UPDATE tokens SET used_at = ?, card_short = ? WHERE id = ? AND used_at IS NULL AND expires >= ?")
      .bind(t, card.short, tok.id, t).run();
    if (claimed.meta.changes !== 1) throw new HttpError(409, "That code has already been used. Please ask for a new one.", "used");

    if (tok.kind === "stamp") {
      // One transaction: add the stamps only if still within the daily limit, and log them in the
      // same step, so two scans at the same instant can't both slip under the limit.
      const [upd, ins] = await db.batch([
        db.prepare(`UPDATE cards SET stamps = stamps + ?, total_stamps = total_stamps + ?, last_seen = ?
          WHERE id = ? AND (? = 0 OR (SELECT COALESCE(SUM(n), 0) FROM events WHERE card_short = ? AND kind = 'stamp' AND at > ?) + ? <= ?)`)
          .bind(tok.n, tok.n, t, card.id, cap, card.short, windowStart, tok.n, cap),
        db.prepare(`INSERT INTO events (at, kind, card_short, n, stamps_after)
          SELECT ?, 'stamp', ?, ?, (SELECT stamps FROM cards WHERE id = ?) WHERE changes() = 1`)
          .bind(t, card.short, tok.n, card.id),
      ]);
      if (upd.meta.changes !== 1) {
        await db.prepare("UPDATE tokens SET used_at = NULL, card_short = NULL WHERE id = ?").bind(tok.id).run();
        await refuse(await stampsInWindow());
      }
      if (ins.meta.changes !== 1) {
        // Safety net: if the database didn't log it in the same step, log it now.
        const now = await db.prepare("SELECT stamps FROM cards WHERE id = ?").bind(card.id).first();
        await logEvent(db, t, "stamp", card.short, tok.n, now.stamps);
      }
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
    if (tok.kind !== "stamp") await logEvent(db, t, tok.kind, card.short, settings.needed, after.stamps); // stamps were logged above
    return json(result);
  }

  if (path === "/api/staff/login" && method === "POST") {
    if (!settings) throw new HttpError(409, "This café has not been set up yet.", "not_configured");
    const key = await clientKey(request);
    if (await checkLock(db, key, LOCK_AFTER, t) || await checkLock(db, "global", GLOBAL_LOCK_AFTER, t)) {
      throw new HttpError(429, "Too many wrong passwords. Please wait 15 minutes and try again.", "locked");
    }
    const b = await body(request);
    const given = pw(b, "password");
    const { hash } = given.length <= 128 ? await hashPin(given, settings.pin_salt) : { hash: "" };
    if (!timingSafeEqual(hash, settings.pin_hash)) {
      await recordFail(db, key, t);
      await recordFail(db, "global", t);
      throw new HttpError(401, "That password isn't right.", "bad_pin");
    }
    await db.prepare("DELETE FROM login_fail WHERE k = ?").bind(key).run();
    // "weak" nudges cafés still on an old 6-digit PIN to change it.
    return json({ token: await issueSession(settings, env), weak: given.length < MIN_PASSWORD });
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
    if (m && method === "DELETE") {
      // Removes the card completely (also how you'd handle a GDPR erasure request).
      // The activity log keeps a "deleted" line with the short code, which isn't personal data.
      const card = await findByShort(db, decodeURIComponent(m[1]));
      await db.prepare("DELETE FROM cards WHERE id = ?").bind(card.id).run();
      await logEvent(db, t, "deleted", card.short, card.stamps, 0);
      return json({ deleted: true, short: formatShortCode(card.short), stamps: card.stamps });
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
      const result = tok.result ? JSON.parse(tok.result) : null;
      const status = tok.used_at ? "used" : result && result.refused ? "refused" : tok.expires < t ? "expired" : "waiting";
      return json({ status, kind: tok.kind, n: tok.n, expires: tok.expires, result });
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

    if (path === "/api/staff/logout-all" && method === "POST") {
      // New signing key = every staff session (including this one) stops working at once.
      // No password needed: anyone logged in may do it, and a thief who does it locks themselves out too.
      await putSettings(db, { session_key: randomId() + randomId() });
      await logEvent(db, t, "logged_out_all", null, null, null);
      return json({ ok: true });
    }

    if (path === "/api/staff/settings" && method === "POST") {
      const b = await body(request);
      const current = pw(b, "currentPassword");
      const { hash } = current.length <= 128 ? await hashPin(current, settings.pin_salt) : { hash: "" };
      if (!timingSafeEqual(hash, settings.pin_hash)) throw new HttpError(401, "Current password isn't right.", "bad_pin");
      const changes = validateShopFields(b, true);
      const newPassword = pw(b, "newPassword");
      if (newPassword) {
        const h = await hashPin(validatePassword(newPassword));
        changes.pin_salt = h.salt;
        changes.pin_hash = h.hash;
        changes.session_key = randomId() + randomId(); // logs every other phone out
      }
      if (b.logo) {
        const logo = decodeLogo(b.logo);
        await db.prepare("INSERT INTO logo (id, type, data, v) VALUES (1, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET type = excluded.type, data = excluded.data, v = excluded.v")
          .bind(logo.type, logo.base64, t).run();
        changes.logo_v = t;
      } else if (b.removeLogo) {
        await db.prepare("DELETE FROM logo WHERE id = 1").run();
        await db.prepare("DELETE FROM settings WHERE k = 'logo_v'").run();
      }
      await putSettings(db, changes);
      await logEvent(db, t, newPassword ? "password_changed" : "settings", null, null, null);
      const s = await getSettings(db);
      return json({ ...publicSettings(s), token: await issueSession(s, env) });
    }
  }

  throw new HttpError(404, "Not found");
}
