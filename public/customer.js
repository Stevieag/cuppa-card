// Customer page. Opened by the phone camera from one of three QR codes:
//   /            the counter poster: just show my card
//   /#c=<card>   my personal card code (join, or restore from my backup photo)
//   /#s=<code>   a one-off stamp or redeem code from the staff phone
import { el, show, api, store, setTheme, brand, stampGrid, banner, progress, readyLabel, dancing } from "./common.js";

const app = document.getElementById("app");
const KEY = "reward_card";

function readHash() {
  const h = new URLSearchParams(location.hash.slice(1));
  // Remove the code from the address bar so a refresh or bookmark can't replay it.
  if (location.hash) history.replaceState(null, "", location.pathname);
  return { card: h.get("c"), code: h.get("s") };
}

let shop = null; // café info: name, logo, colours
function header() {
  return brand(shop);
}

function cardPanel(card, note) {
  const { ready, towards, full, shown } = progress(card);
  const left = card.needed - towards;
  return [
    header(card),
    note,
    ready ? el("div", { class: "ready" },
      dancing(readyLabel(ready, card.reward)),
      el("p", {}, ready === 1 ? "Ask at the till to claim it." : "Ask at the till to claim one.")) : null,
    el("div", { class: "panel centre" },
      ready && !full ? el("p", { class: "muted" }, "Towards your next one") : null,
      el("div", { class: "count" }, String(shown), el("small", {}, ` of ${card.needed}`)),
      stampGrid(shown, card.needed),
      el("p", {}, full ? `Card full! Ask at the till for your free ${card.reward}.` : `${left} more for ${ready ? "another" : "a"} free ${card.reward}.`),
      card.redeemed ? el("p", { class: "muted small" }, `Free ${card.reward}s so far: ${card.redeemed}`) : null,
    ),
    el("div", { class: "panel" },
      el("p", { class: "small" }, "Your card code: ", el("strong", {}, card.short)),
      el("p", { class: "small muted" }, "Keep the photo of your card QR code. If you change phones, scan that photo to get your card back. You can also give this card code to staff."),
      el("p", { class: "small muted" }, "Tip: add this page to your home screen so your card is one tap away."),
    ),
  ];
}

function noCard(info, message, duringScan) {
  show(app,
    header(info),
    el("div", { class: "panel centre" },
      el("h1", {}, "No card on this phone yet"),
      el("p", {}, message || "Ask at the till and we'll set one up for you. It takes a few seconds."),
    ),
    // The most common cause for people who DO have a card: they scanned with a different app this time
    // (e.g. the iPhone Code Scanner), which opens its own browser that can't see their saved card.
    el("div", { class: "panel" },
      el("h2", {}, "Already have a card?"),
      el("p", {}, "Scan with your phone's ", el("strong", {}, "Camera app"), ", the same way you did when you joined. Other scanner apps can't see your saved card."),
      duringScan ? el("p", {}, "The code on the staff screen still works for a couple of minutes, so just scan it again with your Camera app.") : null,
      el("p", { class: "muted small" }, "New phone? Point your Camera app at the photo of your card code to bring your card back."),
    ),
  );
}

function freeScreen(card) {
  const clock = el("div", { class: "clock" });
  const tick = () => { clock.textContent = new Date().toLocaleTimeString("en-GB"); };
  tick();
  const timer = setInterval(tick, 1000);
  const still = Math.floor(card.stamps / card.needed);
  const overlay = el("div", { class: "free", role: "alert" },
    el("div", { class: "pulse", "aria-hidden": "true" }, "✓"),
    dancing(`Free ${card.reward}!`, "big"),
    el("p", {}, "Show this screen to the staff."),
    clock,
    still > 0 ? el("p", { class: "still" }, `You still have ${still} more free ${card.reward}${still === 1 ? "" : "s"} saved up.`) : null,
    el("button", { onclick: () => { clearInterval(timer); overlay.remove(); } }, "Done"),
  );
  document.body.append(overlay);
}

async function start() {
  const { card: hashCard, code } = readHash();
  let info;
  try {
    info = await api("/api/info");
  } catch (e) {
    return show(app, banner("bad", e.message));
  }
  if (!info.configured) return show(app, el("div", { class: "panel" }, el("h1", {}, "Not set up yet"), el("p", {}, "This loyalty card hasn't been set up by the café yet.")));
  shop = info;
  setTheme(info);
  document.title = `${info.name} loyalty card`;

  let stored = store(KEY);
  let note = null;

  if (hashCard && hashCard !== stored) {
    let incoming;
    try {
      incoming = await api("/api/card", { method: "POST", body: { id: hashCard } });
    } catch (e) {
      return noCard(info, e.message);
    }
    if (stored) {
      // This phone already holds a different card. Ask, don't silently overwrite.
      let current = null;
      try { current = await api("/api/card", { method: "POST", body: { id: stored } }); } catch {}
      if (current && current.status === "active" && current.stamps > 0) {
        const choice = await new Promise((resolve) => show(app,
          header(info),
          el("div", { class: "panel" },
            el("h1", {}, "Switch cards?"),
            el("p", {}, `This phone already has card ${current.short} with ${current.stamps} stamps. The card you just scanned is ${incoming.short} with ${incoming.stamps} stamps.`),
            el("button", { onclick: () => resolve("new") }, `Use ${incoming.short}`),
            el("button", { class: "secondary", onclick: () => resolve("old") }, `Keep ${current.short}`),
          )));
        if (choice === "old") {
          await api("/api/card", { method: "POST", body: { id: stored } }); // put the cookie back
          return render(info, current, null);
        }
      }
    }
    store(KEY, incoming.id);
    stored = incoming.id;
    note = banner("good", "Your card is saved on this phone. Now take a photo of the code on the staff screen: that's your backup if you change phones. Next time, scan with your Camera app again, just like now.");
    return render(info, incoming, note);
  }

  if (code) return claim(info, stored, code);
  return load(info, stored, note);
}

async function load(info, id, note) {
  try {
    const card = await api("/api/card", { method: "POST", body: { id: id || "" } });
    if (card.id && card.id !== id) store(KEY, card.id); // recovered from the cookie
    render(info, card, note);
  } catch (e) {
    if (e.code === "no_card") { store(KEY, null); return noCard(info); }
    show(app, header(info), banner("bad", e.message), el("button", { onclick: () => location.reload() }, "Try again"));
  }
}

function render(info, card, note) {
  if (card.status === "replaced") {
    return show(app, header(info), el("div", { class: "panel" }, el("h1", {}, "This card was replaced"),
      el("p", {}, "Staff have moved your stamps to a new card. Ask at the till to scan your new card code.")));
  }
  show(app, ...cardPanel(card, note));
}

async function claim(info, id, code) {
  show(app, header(info), el("p", { class: "centre muted" }, "Adding to your card…"));
  try {
    const r = await api("/api/claim", { method: "POST", body: { card: id || "", token: code } });
    if (!id) {
      // The card came from the cookie: copy its ID back into this browser's storage.
      try { store(KEY, (await api("/api/card", { method: "POST", body: { id: "" } })).id); } catch {}
    }
    if (r.kind === "redeem") {
      render(info, r.card, banner("good", r.repeat ? `Free ${r.card.reward} already claimed with this code.` : `Free ${r.card.reward} claimed. Enjoy!`));
      if (!r.repeat) freeScreen(r.card);
    } else {
      const msg = r.repeat ? "Those stamps are already on your card." : `${r.added} stamp${r.added === 1 ? "" : "s"} added. Thank you!`;
      render(info, r.card, banner("good", msg));
    }
  } catch (e) {
    if (e.code === "no_card") return noCard(info, "This phone can't find your loyalty card. Nothing has been added yet.", true);
    await load(info, id, banner("bad", e.message));
  }
}

start();
// If the card page is already open, the phone may reuse the tab and only change the #part.
window.addEventListener("hashchange", () => { if (location.hash) start(); });
