// Staff (vendor) page: set up the café, add stamps, give a free one, sign up customers, find cards.
import { el, show, api, store, setTheme, brand, mix, stampGrid, banner, progress, standing } from "./common.js";
import { qrSVG } from "./qr.js";

const app = document.getElementById("app");
const TOKEN_KEY = "reward_staff";
let info = null;
let token = store(TOKEN_KEY);
let stop = null; // cancels the current polling/timer screen

function halt() { if (stop) { stop(); stop = null; } }

function qrBox(text) {
  const box = el("div", { class: "qr", "data-qr": text });
  box.innerHTML = qrSVG(text); // SVG built locally from our own encoder
  return box;
}

function back(label = "Back") {
  return el("button", { class: "secondary", onclick: () => home() }, label);
}

function header() {
  return brand(info, el("span", { class: "muted small" }, " · staff"));
}

async function call(path, opts = {}) {
  try {
    return await api(path, { ...opts, token });
  } catch (e) {
    if (e.code === "login") { token = null; store(TOKEN_KEY, null); login(e.message); }
    throw e;
  }
}

// Keep the screen awake while a QR code is showing (where the phone allows it).
async function keepAwake() {
  try {
    const lock = await navigator.wakeLock?.request("screen");
    return () => lock?.release().catch(() => {});
  } catch { return () => {}; }
}

const PASSWORD_HINT = "Three random words is easy to type and very hard to guess, like kettle-orange-bench. Each phone only asks once a month, and your phone can save it.";
const WEAK_KEY = "reward_weak";

// ---------- Setup ----------
function setup(error) {
  const f = {};
  const field = (label, input, hint) => [el("label", { for: input.id }, label), input, hint ? el("p", { class: "muted small" }, hint) : null];
  f.name = el("input", { id: "name", autocomplete: "off", maxlength: 60, placeholder: "e.g. The Corner Café" });
  f.reward = el("input", { id: "reward", value: "coffee", maxlength: 40 });
  f.needed = el("input", { id: "needed", type: "number", inputmode: "numeric", value: "10", min: 2, max: 30 });
  f.colour = el("input", { id: "colour", type: "color", value: "#6b4226" });
  f.pin = el("input", { id: "pin", type: "password", autocomplete: "new-password", autocapitalize: "off", maxlength: 128 });
  f.pin2 = el("input", { id: "pin2", type: "password", autocomplete: "new-password", autocapitalize: "off", maxlength: 128 });
  f.code = el("input", { id: "setupcode", autocomplete: "off" });
  const msg = el("div");
  if (error) msg.append(banner("bad", error));

  const submit = async () => {
    msg.replaceChildren();
    if (f.pin.value !== f.pin2.value) return msg.append(banner("bad", "The two passwords don't match."));
    try {
      const r = await api("/api/setup", { method: "POST", body: {
        name: f.name.value, reward: f.reward.value, needed: Number(f.needed.value),
        colour: f.colour.value, password: f.pin.value, setupCode: f.code.value,
      } });
      token = r.token; store(TOKEN_KEY, token);
      info = { configured: true, name: r.name, reward: r.reward, needed: r.needed, colour: r.colour, bg: r.bg, logo: r.logo };
      setTheme(info);
      home(banner("good", "All set up. You're ready to go."));
    } catch (e) { msg.append(banner("bad", e.message)); }
  };

  show(app,
    el("h1", {}, "Set up your loyalty card"),
    el("p", { class: "muted" }, "You only do this once. You can change it later in Settings."),
    el("div", { class: "panel" },
      field("Café name", f.name),
      field("What's the free reward?", f.reward, "One word works best: coffee, breakfast, cake."),
      field("Stamps needed for a free one", f.needed),
      field("Card colour", f.colour),
      field("Staff password (at least 10 characters)", f.pin, PASSWORD_HINT),
      field("Type the password again", f.pin2),
      info && info.setupCodeRequired ? field("Setup code", f.code, "From whoever installed this for you.") : null,
    ),
    msg,
    el("button", { onclick: submit }, "Finish setup"),
  );
}

// ---------- Login ----------
function login(error) {
  halt();
  const pin = el("input", { id: "pin", type: "password", autocomplete: "current-password", autocapitalize: "off", maxlength: 128 });
  const msg = el("div");
  if (error) msg.append(banner("bad", error));
  const go = async () => {
    msg.replaceChildren();
    try {
      const r = await api("/api/staff/login", { method: "POST", body: { password: pin.value } });
      token = r.token;
      store(TOKEN_KEY, token);
      store(WEAK_KEY, r.weak ? "1" : null);
      home();
    } catch (e) { msg.append(banner("bad", e.message)); pin.value = ""; }
  };
  pin.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  show(app, header(), el("h1", {}, "Staff log in"),
    el("div", { class: "panel" }, el("label", { for: "pin" }, "Staff password"), pin,
      el("p", { class: "muted small" }, "This phone will stay logged in for 30 days."),
      el("p", { class: "muted small" }, "Forgotten it? Whoever set up the loyalty card can reset it. The steps are in the setup sheet.")),
    msg, el("button", { onclick: go }, "Log in"));
  pin.focus();
}

// ---------- Home ----------
function home(note) {
  // Buttons call this with their click event; only show real messages, never "[object PointerEvent]".
  if (!(note instanceof Node)) note = null;
  halt();
  if (!token) return login();
  const weak = store(WEAK_KEY) ? el("div", { class: "banner bad", role: "alert" },
    "Your staff password is a short PIN, which can be guessed. ",
    el("a", { href: "#", onclick: (e) => { e.preventDefault(); settings(); } }, "Change it in Settings"), ".") : null;
  show(app, header(), note, weak,
    el("div", { class: "menu" },
      el("button", { class: "wide", onclick: () => stampScreen() }, "Add stamps"),
      el("button", { class: "wide", onclick: () => showCode("redeem") }, `Free ${info.reward}`),
      el("button", { class: "secondary", onclick: newCustomer }, "New customer"),
      el("button", { class: "secondary", onclick: () => findCard() }, "Find a card"),
      el("button", { class: "secondary", onclick: today }, "Today"),
      el("button", { class: "secondary", onclick: settings }, "Settings"),
    ),
  );
}

// ---------- Add stamps ----------
function stampScreen() {
  halt();
  let n = 1;
  const out = el("output", { id: "count", "aria-live": "polite" }, "1");
  const set = (v) => { n = Math.max(1, Math.min(20, v)); out.textContent = String(n); };
  show(app, header(), el("h1", {}, "How many stamps?"),
    el("div", { class: "panel" },
      el("div", { class: "stepper" },
        el("button", { "aria-label": "One fewer", onclick: () => set(n - 1) }, "−"),
        out,
        el("button", { "aria-label": "One more", onclick: () => set(n + 1) }, "+")),
      el("div", { class: "quick" }, [1, 2, 3, 4, 5].map((v) => el("button", { class: "secondary", onclick: () => set(v) }, String(v)))),
    ),
    el("button", { id: "show-code", onclick: () => showCode("stamp", n) }, "Show code"),
    back());
}

// ---------- One-off code screen (stamp or redeem) ----------
async function showCode(kind, n) {
  halt();
  let code;
  try {
    code = await call("/api/staff/codes", { method: "POST", body: { kind, n } });
  } catch (e) { if (e.code !== "login") home(banner("bad", e.message)); return; }

  const url = `${location.origin}/#s=${code.token}`;
  const bar = el("div");
  const status = el("p", { class: "centre muted", id: "code-status" }, "Waiting for the customer to scan…");
  const title = kind === "redeem"
    ? `Free ${info.reward}: customer scans this`
    : `${n} stamp${n === 1 ? "" : "s"}: customer scans this`;
  show(app, header(), el("h1", { class: "centre" }, title), qrBox(url),
    el("div", { class: "timer" }, bar), status,
    el("p", { class: "muted small centre" }, "They point their phone's Camera app at the code and tap the link. Not a scanner app: those can't see their card."),
    back("Cancel"));

  const release = await keepAwake();
  let done = false;
  const total = code.expires - Date.now();
  const tick = setInterval(() => {
    const left = Math.max(0, code.expires - Date.now());
    bar.style.width = `${(left / total) * 100}%`;
  }, 1000);
  const poll = setInterval(async () => {
    if (done) return;
    try {
      const s = await call(`/api/staff/codes/${code.token}`);
      if (s.status === "used") { done = true; halt(); codeUsed(s); }
      else if (s.status === "refused") { done = true; halt(); codeRefused(s); }
      else if (s.status === "expired") { done = true; halt(); codeExpired(kind, n); }
    } catch {}
  }, 1500);
  stop = () => { done = true; clearInterval(tick); clearInterval(poll); release(); };
}

function codeUsed(s) {
  const c = s.result.card;
  const msg = s.kind === "redeem"
    ? `Free ${info.reward} claimed on card ${c.short}. Hand it over! They now have ${standing(c, info.reward)}.`
    : `Added ${s.result.added} to card ${c.short}. They now have ${standing(c, info.reward)}.`;
  show(app, header(), el("h1", { class: "centre" }, "✓ Done"), banner("good", msg),
    stampGrid(progress(c).towards, c.needed),
    el("button", { onclick: () => home() }, "Back to start"));
}

function codeRefused(s) {
  const r = s.result;
  show(app, header(), el("h1", { class: "centre" }, "Not added"),
    banner("bad", `Card ${r.card} has already had ${r.used} stamp${r.used === 1 ? "" : "s"} in the last 24 hours. The limit is ${r.cap}, so nothing was added.`),
    el("p", { class: "muted small" }, "You can change the limit in Settings. To make an exception, use Find a card → Add 1."),
    el("button", { onclick: () => home() }, "Back to start"));
}

function codeExpired(kind, n) {
  show(app, header(), banner("bad", "That code ran out before it was scanned. Nothing was added."),
    el("button", { onclick: () => showCode(kind, n) }, "Make a new code"), back());
}

// ---------- New customer ----------
function newCustomer() {
  halt();
  const start = el("input", { id: "start", type: "number", inputmode: "numeric", value: "0", min: 0, max: 50 });
  const note = el("input", { id: "note", maxlength: 40, autocomplete: "off", placeholder: "Optional, e.g. Jean" });
  const msg = el("div");
  const go = async () => {
    try {
      const c = await call("/api/staff/cards", { method: "POST", body: { startStamps: Number(start.value || 0), note: note.value } });
      cardQR(c, true);
    } catch (e) { msg.replaceChildren(banner("bad", e.message)); }
  };
  show(app, header(), el("h1", {}, "New customer"),
    el("div", { class: "panel" },
      el("label", { for: "start" }, "Stamps from their paper card"), start,
      el("p", { class: "muted small" }, "Moving from paper? Enter their stamps, then mark the paper card \"digital\" so it isn't stamped again."),
      el("label", { for: "note" }, "Name or note (optional)"), note,
      el("p", { class: "muted small" }, "Helps you find them later. A first name is plenty.")),
    msg, el("button", { id: "make-card", onclick: go }, "Make their card"), back());
}

async function cardQR(c, isNew) {
  halt();
  const url = `${location.origin}/#c=${c.id}`;
  const status = el("div", { id: "card-status" });
  show(app, header(),
    el("h1", { class: "centre" }, isNew ? "Their new card" : "Their card code"),
    qrBox(url),
    el("div", { class: "shortcode", id: "shortcode" }, c.short),
    el("div", { class: "panel" },
      el("ol", {},
        el("li", {}, "Customer points their phone's ", el("strong", {}, "Camera app"), " at this and taps the link. Not a QR scanner app."),
        el("li", {}, "Customer takes a photo of this screen. That's their backup."),
        el("li", {}, "Write ", el("strong", {}, c.short), " on the back of their paper card."))),
    status,
    el("button", { onclick: () => home() }, "Done"));
  const release = await keepAwake();
  const poll = setInterval(async () => {
    try {
      const s = await call(`/api/staff/cards/${encodeURIComponent(c.short)}`);
      if (s.last_seen) { status.replaceChildren(banner("good", "✓ The card is open on their phone.")); clearInterval(poll); }
    } catch {}
  }, 2000);
  stop = () => { clearInterval(poll); release(); };
}

// ---------- Find a card ----------
function findCard(prefill = "", note) {
  halt();
  const input = el("input", { id: "find", autocomplete: "off", autocapitalize: "characters", placeholder: "e.g. K7QM-4TXP", value: prefill });
  const msg = el("div");
  const go = async () => {
    try { cardDetail(await call(`/api/staff/cards/${encodeURIComponent(input.value)}`)); }
    catch (e) { msg.replaceChildren(banner("bad", e.message)); }
  };
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  show(app, header(), el("h1", {}, "Find a card"), note,
    el("div", { class: "panel" }, el("label", { for: "find" }, "Card code (on the back of their paper card)"), input),
    msg, el("button", { id: "find-go", onclick: go }, "Find"), back());
}

function cardDetail(c, note) {
  halt();
  const msg = el("div");
  if (note) msg.append(note);
  const adjust = async (delta) => {
    try { const r = await call(`/api/staff/cards/${encodeURIComponent(c.short)}/adjust`, { method: "POST", body: { delta } });
      cardDetail({ ...c, ...r }, banner("good", `Card now has ${r.stamps} stamps.`)); }
    catch (e) { msg.replaceChildren(banner("bad", e.message)); }
  };
  const remove = async () => {
    const lost = c.stamps ? ` Their ${c.stamps} stamp${c.stamps === 1 ? "" : "s"} will be lost.` : "";
    if (!confirm(`Delete card ${c.short} for good?${lost} Their phone and any photo of the card will stop working. This can't be undone.`)) return;
    try {
      const r = await call(`/api/staff/cards/${encodeURIComponent(c.short)}`, { method: "DELETE" });
      home(banner("good", `Card ${r.short} deleted.`));
    } catch (e) { msg.replaceChildren(banner("bad", e.message)); }
  };
  const replace = async () => {
    if (!confirm(`Replace card ${c.short}? The old card and any photo of it will stop working. Their ${c.stamps} stamps move to the new card.`)) return;
    try { cardQR(await call(`/api/staff/cards/${encodeURIComponent(c.short)}/replace`, { method: "POST", body: {} }), true); }
    catch (e) { msg.replaceChildren(banner("bad", e.message)); }
  };
  const active = c.status === "active";
  show(app, header(), el("h1", {}, `Card ${c.short}`), msg,
    el("div", { class: "panel centre" },
      progress(c).ready ? el("p", {}, el("strong", {}, `${progress(c).ready} free ${info.reward}${progress(c).ready === 1 ? "" : "s"} ready`)) : null,
      el("div", { class: "count" }, String(progress(c).towards), el("small", {}, ` of ${c.needed}`)),
      stampGrid(progress(c).towards, c.needed),
      el("p", { class: "muted small" }, `${c.stamps} stamps in total.`),
      c.note ? el("p", {}, `Note: ${c.note}`) : null,
      el("p", { class: "muted small" }, `Free ${info.reward}s claimed: ${c.redeemed}. Joined ${new Date(c.created).toLocaleDateString("en-GB")}.`),
      active ? null : el("p", {}, el("strong", {}, "This card has been replaced and no longer works."))),
    active ? el("button", { onclick: () => cardQR(c, false) }, "Show their card QR again") : null,
    active ? el("div", { class: "row" },
      el("button", { class: "secondary", onclick: () => adjust(-1) }, "Take 1 off"),
      el("button", { class: "secondary", onclick: () => adjust(1) }, "Add 1")) : null,
    active ? el("button", { class: "danger", onclick: replace }, "Lost or stolen: replace card") : null,
    el("button", { class: "secondary", id: "delete-card", onclick: remove }, "Delete card"),
    back());
}

// ---------- Today ----------
async function today() {
  halt();
  let a;
  try { a = await call("/api/staff/activity"); } catch (e) { if (e.code !== "login") home(banner("bad", e.message)); return; }
  const label = { stamp: "Stamps", redeem: `Free ${info.reward}`, new_card: "New card", replaced: "Replaced", adjust: "Fixed", setup: "Set up", settings: "Settings", pin_changed: "PIN changed", password_changed: "Password changed", password_reset: "Password reset", logged_out_all: "All phones logged out", deleted: "Deleted" };
  show(app, header(), el("h1", {}, "Last 24 hours"),
    el("div", { class: "stats" },
      el("div", {}, el("b", {}, String(a.last24h.stamps)), "stamps"),
      el("div", {}, el("b", {}, String(a.last24h.redeemed)), `free ${info.reward}s`),
      el("div", {}, el("b", {}, String(a.last24h.joined)), "new cards")),
    el("p", { class: "muted small" }, `${a.activeCards} cards in use.`),
    el("div", { class: "panel" }, el("table", { class: "log" }, a.events.map((e) =>
      el("tr", {},
        el("td", {}, new Date(e.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })),
        el("td", {}, label[e.kind] || e.kind),
        el("td", {}, e.card_short || ""),
        el("td", {}, e.n === null ? "" : (e.kind === "adjust" && e.n > 0 ? "+" : "") + e.n))))),
    back());
}

async function logoutAll() {
  if (!confirm("Log out every staff phone, including this one? Everyone will need the staff password to log back in.")) return;
  try {
    await call("/api/staff/logout-all", { method: "POST", body: {} });
    token = null; store(TOKEN_KEY, null);
    login();
    app.querySelector("h1")?.after(banner("good", "Every staff phone has been logged out."));
  } catch (e) { if (e.code !== "login") home(banner("bad", e.message)); }
}

// ---------- Logo helpers ----------
const LOGO_MAX_SIDE = 400;
const LOGO_MAX_BYTES = 250 * 1024;

function readImage(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onerror = () => reject(new Error("Couldn't read that picture."));
    fr.onload = () => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Couldn't read that picture. Try a PNG or JPEG."));
      img.src = fr.result; // data: URL (allowed by the page's security policy)
    };
    fr.readAsDataURL(file);
  });
}

// Shrink to 400px and re-encode. Re-drawing also strips hidden photo data such as GPS location.
function shrinkLogo(img) {
  const scale = Math.min(1, LOGO_MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(img.naturalWidth * scale));
  c.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const g = c.getContext("2d");
  g.drawImage(img, 0, 0, c.width, c.height);
  const size = (u) => Math.ceil((u.length - u.indexOf(",") - 1) * 3 / 4);
  let url = c.toDataURL("image/png");
  if (size(url) > LOGO_MAX_BYTES) {
    const webp = c.toDataURL("image/webp", 0.9);
    if (webp.startsWith("data:image/webp") && size(webp) < size(url)) url = webp;
  }
  if (size(url) > LOGO_MAX_BYTES) {
    // JPEG has no see-through parts, so paint a white background first.
    const j = document.createElement("canvas"); j.width = c.width; j.height = c.height;
    const jg = j.getContext("2d"); jg.fillStyle = "#ffffff"; jg.fillRect(0, 0, j.width, j.height); jg.drawImage(c, 0, 0);
    url = j.toDataURL("image/jpeg", 0.85);
  }
  return { url, canvas: c };
}

// The logo's main colours, most common first, skipping near-white and see-through pixels.
function logoColours(canvas, max = 5) {
  const s = 64, c = document.createElement("canvas"); c.width = s; c.height = s;
  const g = c.getContext("2d"); g.drawImage(canvas, 0, 0, s, s);
  const px = g.getImageData(0, 0, s, s).data;
  const buckets = new Map();
  for (let i = 0; i < px.length; i += 4) {
    const [r, gr, b, a] = [px[i], px[i + 1], px[i + 2], px[i + 3]];
    if (a < 200 || Math.min(r, gr, b) > 232) continue;
    const key = (r >> 4) << 8 | (gr >> 4) << 4 | (b >> 4);
    const e = buckets.get(key) || { n: 0, r: 0, g: 0, b: 0 };
    e.n++; e.r += r; e.g += gr; e.b += b; buckets.set(key, e);
  }
  const ranked = [...buckets.values()].sort((x, y) => y.n - x.n)
    .map((e) => "#" + [e.r, e.g, e.b].map((v) => Math.round(v / e.n).toString(16).padStart(2, "0")).join(""));
  const out = [];
  const dist = (a, b) => Math.hypot(...[1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)));
  for (const col of ranked) {
    if (out.every((o) => dist(o, col) > 60)) out.push(col);
    if (out.length === max) break;
  }
  return out;
}

function swatches(colours, onPick, label) {
  return el("div", { class: "swatches", role: "group", "aria-label": label },
    colours.map((col) => {
      const b = el("button", { type: "button", class: "swatch", title: col, "aria-label": `Use ${col}`, onclick: () => onPick(col) });
      b.style.background = col;
      return b;
    }));
}

// ---------- Settings ----------
function settings() {
  halt();
  const f = {
    name: el("input", { id: "s-name", value: info.name, maxlength: 60 }),
    reward: el("input", { id: "s-reward", value: info.reward, maxlength: 40 }),
    needed: el("input", { id: "s-needed", type: "number", inputmode: "numeric", value: String(info.needed) }),
    daily: el("input", { id: "s-daily", type: "number", inputmode: "numeric", min: 1, max: 30, placeholder: "No limit", value: info.dailyCap ? String(info.dailyCap) : "" }),
    colour: el("input", { id: "s-colour", type: "color", value: info.colour }),
    bg: el("input", { id: "s-bg", type: "color", value: info.bg || "#fbf7f1" }),
    logo: el("input", { id: "s-logo", type: "file", accept: "image/png,image/jpeg,image/webp,image/*" }),
    newPin: el("input", { id: "s-newpin", type: "password", autocomplete: "new-password", autocapitalize: "off", maxlength: 128 }),
    currentPin: el("input", { id: "s-pin", type: "password", autocomplete: "current-password", autocapitalize: "off", maxlength: 128 }),
  };
  const msg = el("div");
  let newLogo = null, removeLogo = false;
  const logoPreview = el("div", { class: "logo-preview" });
  const logoSwatches = el("div");
  const bgSwatches = el("div");
  const preview = el("div", { class: "preview" });
  const refresh = () => {
    // Live preview of the palette, with readable text worked out automatically.
    setTheme({ colour: f.colour.value, bg: f.bg.value });
    bgSwatches.replaceChildren(el("p", { class: "muted small" }, "Suggested backgrounds:"),
      swatches(["#ffffff", "#fbf7f1", mix(f.colour.value, "#ffffff", 0.9), mix(f.colour.value, "#000000", 0.75)],
        (col) => { f.bg.value = col; refresh(); }, "Background suggestions"));
    preview.replaceChildren(el("p", { class: "small muted" }, "Preview"),
      el("div", { class: "count" }, "3", el("small", {}, ` of ${f.needed.value || info.needed}`)),
      stampGrid(3, Math.max(2, Math.min(30, Number(f.needed.value) || info.needed))));
  };
  const showLogo = (src) => logoPreview.replaceChildren(src
    ? el("img", { src, alt: "Logo preview", id: "logo-preview-img" })
    : el("p", { class: "muted small" }, "No logo yet."));
  showLogo(info.logo ? `/api/logo?v=${info.logo}` : null);
  f.colour.addEventListener("input", refresh);
  f.bg.addEventListener("input", refresh);
  f.needed.addEventListener("input", refresh);
  f.logo.addEventListener("change", async () => {
    const file = f.logo.files && f.logo.files[0];
    if (!file) return;
    msg.replaceChildren();
    try {
      const { url, canvas } = shrinkLogo(await readImage(file));
      newLogo = url; removeLogo = false;
      showLogo(url);
      const cols = logoColours(canvas);
      logoSwatches.replaceChildren(cols.length
        ? el("div", {}, el("p", { class: "muted small" }, "Colours from your logo. Tap one to use it as the main colour:"),
            swatches(cols, (col) => { f.colour.value = col; refresh(); }, "Colours from logo"))
        : "");
    } catch (e) { msg.replaceChildren(banner("bad", e.message)); }
  });
  const removeBtn = el("button", { type: "button", class: "secondary", id: "remove-logo", onclick: () => {
    newLogo = null; removeLogo = true; f.logo.value = ""; showLogo(null); logoSwatches.replaceChildren();
  } }, "Remove logo");
  const cancel = () => { setTheme(info); home(); };
  const save = async () => {
    try {
      const r = await call("/api/staff/settings", { method: "POST", body: {
        name: f.name.value, reward: f.reward.value, needed: Number(f.needed.value), colour: f.colour.value, bg: f.bg.value,
        dailyCap: f.daily.value === "" ? 0 : Number(f.daily.value),
        logo: newLogo || undefined, removeLogo: removeLogo || undefined,
        newPassword: f.newPin.value || undefined, currentPassword: f.currentPin.value } });
      token = r.token; store(TOKEN_KEY, token);
      if (f.newPin.value) store(WEAK_KEY, null);
      info = { ...info, ...r };
      setTheme(info);
      home(banner("good", f.newPin.value ? "Saved. Other staff phones will need the new password." : "Saved."));
    } catch (e) { if (e.code !== "login") msg.replaceChildren(banner("bad", e.message)); }
  };
  const lbl = (id, text) => el("label", { for: id }, text);
  show(app, header(), el("h1", {}, "Settings"),
    el("div", { class: "panel" },
      lbl("s-name", "Café name"), f.name,
      lbl("s-reward", "Free reward"), f.reward,
      lbl("s-needed", "Stamps needed"), f.needed,
      el("p", { class: "muted small" }, "Changing this affects every card straight away."),
      lbl("s-daily", "Most stamps a card can get in any 24 hours"), f.daily,
      el("p", { class: "muted small" }, "Leave blank for no limit. Serving alcohol? UK licensing rules restrict rewarding people for drinking within 24 hours. Setting this to 1 means the reward takes several visits to earn."),
      lbl("s-newpin", "New staff password (leave blank to keep)"), f.newPin,
      el("p", { class: "muted small" }, PASSWORD_HINT)),
    el("div", { class: "panel" },
      el("h2", {}, "Logo and colours"),
      lbl("s-logo", "Logo"), logoPreview, f.logo, removeBtn,
      el("p", { class: "muted small" }, "PNG or JPEG works best. It's shrunk to fit automatically."),
      logoSwatches,
      lbl("s-colour", "Main colour (buttons and stamps)"), f.colour,
      lbl("s-bg", "Background colour"), f.bg, bgSwatches,
      el("p", { class: "muted small" }, "Text colours are picked for you so the card is always easy to read."),
      preview),
    el("div", { class: "panel" }, lbl("s-pin", "Current password, to save changes"), f.currentPin),
    msg,
    el("button", { onclick: save }, "Save"),
    el("a", { class: "button secondary", href: "/poster", target: "_blank", rel: "noopener" }, "Print counter poster"),
    el("button", { class: "secondary", onclick: () => { token = null; store(TOKEN_KEY, null); login(); } }, "Log out this phone"),
    el("button", { class: "danger", id: "logout-all", onclick: logoutAll }, "Log out every staff phone"),
    el("p", { class: "muted small" }, "Use this if a staff phone is lost or stolen, or someone has left. Every phone, this one included, will need the password again."),
    el("button", { class: "secondary", onclick: cancel }, "Back"));
  refresh();
}

// ---------- Start ----------
(async () => {
  try { info = await api("/api/info"); }
  catch (e) { return show(app, banner("bad", e.message), el("button", { onclick: () => location.reload() }, "Try again")); }
  if (!info.configured) return setup();
  setTheme(info);
  document.title = `Staff · ${info.name}`;
  token ? home() : login();
})();
