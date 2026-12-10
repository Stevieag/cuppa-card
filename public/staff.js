// Staff (vendor) page: set up the café, add stamps, give a free one, sign up customers, find cards.
import { el, show, api, store, setAccent, stampGrid, banner } from "./common.js";
import { qrSVG } from "./qr.js";

const app = document.getElementById("app");
const TOKEN_KEY = "cuppa_staff";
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
  return el("button", { class: "secondary", onclick: home }, label);
}

function header() {
  return el("div", { class: "brand" }, el("span", { class: "dot" }), info ? info.name : "Loyalty card", el("span", { class: "muted small" }, " · staff"));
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

// ---------- Setup ----------
function setup(error) {
  const f = {};
  const field = (label, input, hint) => [el("label", { for: input.id }, label), input, hint ? el("p", { class: "muted small" }, hint) : null];
  f.name = el("input", { id: "name", autocomplete: "off", maxlength: 60, placeholder: "e.g. The Corner Café" });
  f.reward = el("input", { id: "reward", value: "coffee", maxlength: 40 });
  f.needed = el("input", { id: "needed", type: "number", inputmode: "numeric", value: "10", min: 2, max: 30 });
  f.colour = el("input", { id: "colour", type: "color", value: "#6b4226" });
  f.pin = el("input", { id: "pin", type: "password", inputmode: "numeric", autocomplete: "new-password", maxlength: 12 });
  f.pin2 = el("input", { id: "pin2", type: "password", inputmode: "numeric", autocomplete: "new-password", maxlength: 12 });
  f.code = el("input", { id: "setupcode", autocomplete: "off" });
  const msg = el("div");
  if (error) msg.append(banner("bad", error));

  const submit = async () => {
    msg.replaceChildren();
    if (f.pin.value !== f.pin2.value) return msg.append(banner("bad", "The two PINs don't match."));
    try {
      const r = await api("/api/setup", { method: "POST", body: {
        name: f.name.value, reward: f.reward.value, needed: Number(f.needed.value),
        colour: f.colour.value, pin: f.pin.value, setupCode: f.code.value,
      } });
      token = r.token; store(TOKEN_KEY, token);
      info = { configured: true, name: r.name, reward: r.reward, needed: r.needed, colour: r.colour };
      setAccent(info.colour);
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
      field("Staff PIN (6 to 12 digits)", f.pin, "Staff type this once on each phone. Don't use a birthday."),
      field("Type the PIN again", f.pin2),
      info && info.setupCodeRequired ? field("Setup code", f.code, "From whoever installed this for you.") : null,
    ),
    msg,
    el("button", { onclick: submit }, "Finish setup"),
  );
}

// ---------- Login ----------
function login(error) {
  halt();
  const pin = el("input", { id: "pin", type: "password", inputmode: "numeric", autocomplete: "current-password", maxlength: 12 });
  const msg = el("div");
  if (error) msg.append(banner("bad", error));
  const go = async () => {
    msg.replaceChildren();
    try {
      token = (await api("/api/staff/login", { method: "POST", body: { pin: pin.value } })).token;
      store(TOKEN_KEY, token);
      home();
    } catch (e) { msg.append(banner("bad", e.message)); pin.value = ""; }
  };
  pin.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  show(app, header(), el("h1", {}, "Staff log in"),
    el("div", { class: "panel" }, el("label", { for: "pin" }, "Staff PIN"), pin,
      el("p", { class: "muted small" }, "This phone will stay logged in for 30 days.")),
    msg, el("button", { onclick: go }, "Log in"));
  pin.focus();
}

// ---------- Home ----------
function home(note) {
  halt();
  if (!token) return login();
  show(app, header(), note,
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
    el("p", { class: "muted small centre" }, "They point their phone camera at the code and tap the link."),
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
      else if (s.status === "expired") { done = true; halt(); codeExpired(kind, n); }
    } catch {}
  }, 1500);
  stop = () => { done = true; clearInterval(tick); clearInterval(poll); release(); };
}

function codeUsed(s) {
  const c = s.result.card;
  const msg = s.kind === "redeem"
    ? `Free ${info.reward} claimed on card ${c.short}. Hand it over! They now have ${c.stamps} of ${c.needed}.`
    : `Added ${s.result.added} to card ${c.short}. They now have ${c.stamps} of ${c.needed}.`;
  show(app, header(), el("h1", { class: "centre" }, "✓ Done"), banner("good", msg),
    stampGrid(c.stamps, c.needed),
    el("button", { onclick: home }, "Back to start"));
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
        el("li", {}, "Customer scans this with their phone camera."),
        el("li", {}, "Customer takes a photo of this screen. That's their backup."),
        el("li", {}, "Write ", el("strong", {}, c.short), " on the back of their paper card."))),
    status,
    el("button", { onclick: home }, "Done"));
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
  const replace = async () => {
    if (!confirm(`Replace card ${c.short}? The old card and any photo of it will stop working. Their ${c.stamps} stamps move to the new card.`)) return;
    try { cardQR(await call(`/api/staff/cards/${encodeURIComponent(c.short)}/replace`, { method: "POST", body: {} }), true); }
    catch (e) { msg.replaceChildren(banner("bad", e.message)); }
  };
  const active = c.status === "active";
  show(app, header(), el("h1", {}, `Card ${c.short}`), msg,
    el("div", { class: "panel centre" },
      el("div", { class: "count" }, String(c.stamps), el("small", {}, ` of ${c.needed}`)),
      stampGrid(c.stamps, c.needed),
      c.note ? el("p", {}, `Note: ${c.note}`) : null,
      el("p", { class: "muted small" }, `Free ${info.reward}s claimed: ${c.redeemed}. Joined ${new Date(c.created).toLocaleDateString("en-GB")}.`),
      active ? null : el("p", {}, el("strong", {}, "This card has been replaced and no longer works."))),
    active ? el("button", { onclick: () => cardQR(c, false) }, "Show their card QR again") : null,
    active ? el("div", { class: "row" },
      el("button", { class: "secondary", onclick: () => adjust(-1) }, "Take 1 off"),
      el("button", { class: "secondary", onclick: () => adjust(1) }, "Add 1")) : null,
    active ? el("button", { class: "danger", onclick: replace }, "Lost or stolen: replace card") : null,
    back());
}

// ---------- Today ----------
async function today() {
  halt();
  let a;
  try { a = await call("/api/staff/activity"); } catch (e) { if (e.code !== "login") home(banner("bad", e.message)); return; }
  const label = { stamp: "Stamps", redeem: `Free ${info.reward}`, new_card: "New card", replaced: "Replaced", adjust: "Fixed", setup: "Set up", settings: "Settings", pin_changed: "PIN changed" };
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

// ---------- Settings ----------
function settings() {
  halt();
  const f = {
    name: el("input", { id: "s-name", value: info.name, maxlength: 60 }),
    reward: el("input", { id: "s-reward", value: info.reward, maxlength: 40 }),
    needed: el("input", { id: "s-needed", type: "number", inputmode: "numeric", value: String(info.needed) }),
    colour: el("input", { id: "s-colour", type: "color", value: info.colour }),
    newPin: el("input", { id: "s-newpin", type: "password", inputmode: "numeric", autocomplete: "new-password" }),
    currentPin: el("input", { id: "s-pin", type: "password", inputmode: "numeric", autocomplete: "current-password" }),
  };
  const msg = el("div");
  const save = async () => {
    try {
      const r = await call("/api/staff/settings", { method: "POST", body: {
        name: f.name.value, reward: f.reward.value, needed: Number(f.needed.value), colour: f.colour.value,
        newPin: f.newPin.value || undefined, currentPin: f.currentPin.value } });
      token = r.token; store(TOKEN_KEY, token);
      info = { ...info, ...r };
      setAccent(info.colour);
      home(banner("good", f.newPin.value ? "Saved. Other staff phones will need the new PIN." : "Saved."));
    } catch (e) { if (e.code !== "login") msg.replaceChildren(banner("bad", e.message)); }
  };
  const lbl = (id, text) => el("label", { for: id }, text);
  show(app, header(), el("h1", {}, "Settings"),
    el("div", { class: "panel" },
      lbl("s-name", "Café name"), f.name,
      lbl("s-reward", "Free reward"), f.reward,
      lbl("s-needed", "Stamps needed"), f.needed,
      el("p", { class: "muted small" }, "Changing this affects every card straight away."),
      lbl("s-colour", "Card colour"), f.colour,
      lbl("s-newpin", "New staff PIN (leave blank to keep)"), f.newPin),
    el("div", { class: "panel" }, lbl("s-pin", "Current PIN, to save changes"), f.currentPin),
    msg,
    el("button", { onclick: save }, "Save"),
    el("a", { class: "button secondary", href: "/poster", target: "_blank", rel: "noopener" }, "Print counter poster"),
    el("button", { class: "secondary", onclick: () => { token = null; store(TOKEN_KEY, null); login(); } }, "Log out this phone"),
    back());
}

// ---------- Start ----------
(async () => {
  try { info = await api("/api/info"); }
  catch (e) { return show(app, banner("bad", e.message), el("button", { onclick: () => location.reload() }, "Try again")); }
  if (!info.configured) return setup();
  setAccent(info.colour);
  document.title = `Staff · ${info.name}`;
  token ? home() : login();
})();
