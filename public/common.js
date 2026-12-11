// Shared helpers for the customer and staff pages.

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

export function show(root, ...children) {
  root.replaceChildren(...children.flat().filter(Boolean));
  window.scrollTo(0, 0);
}

export async function api(path, { method = "GET", body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (token) headers.authorization = `Bearer ${token}`;
  let res;
  try {
    res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: "same-origin" });
  } catch {
    const e = new Error("No connection. Check the Wi-Fi or mobile signal and try again.");
    e.code = "offline";
    throw e;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(data.error || "Something went wrong.");
    e.code = data.code;
    e.status = res.status;
    throw e;
  }
  return data;
}

export function store(key, value) {
  try {
    if (value === undefined) return localStorage.getItem(key);
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch { return null; }
}

// ---- Brand palette with built-in readability ----
// The café picks a main colour and a background. Text and button-label colours are then chosen
// automatically for strong contrast (WCAG), so no palette can make the card hard to read.
const hex = (c) => /^#[0-9a-fA-F]{6}$/.test(c || "");
const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const toHex = (a) => "#" + a.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");
export const mix = (a, b, t) => toHex(rgb(a).map((v, i) => v + (rgb(b)[i] - v) * t));
export function luminance(c) {
  const [r, g, b] = rgb(c).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}
export function themeFor(colour, bg) {
  const accent = hex(colour) ? colour : "#6b4226";
  const back = hex(bg) ? bg : "#fbf7f1";
  const dark = luminance(back) < 0.18;
  const ink = dark ? "#f7f3ee" : "#221a14";
  const card = dark ? mix(back, "#ffffff", 0.07) : "#ffffff";
  let muted = dark ? "#cfc7bd" : "#62564c";
  if (contrast(muted, card) < 4.5) muted = ink;
  return {
    "--accent": accent,
    "--bg": back,
    "--card": card,
    "--ink": ink,
    "--muted": muted,
    "--line": dark ? mix(back, "#ffffff", 0.25) : mix(back, "#000000", 0.1),
    // Label on a main-colour button: whichever of white or near-black reads better.
    "--on-accent": contrast(accent, "#ffffff") >= contrast(accent, "#111111") ? "#ffffff" : "#111111",
    // Main colour used as text (headings, counts): only if it's readable on the background.
    "--accent-text": contrast(accent, card) >= 3 && contrast(accent, back) >= 3 ? accent : ink,
  };
}
export function setTheme(info) {
  const t = themeFor(info && info.colour, info && info.bg);
  for (const [k, v] of Object.entries(t)) document.documentElement.style.setProperty(k, v);
}
/** Café name with its logo (or a coloured dot if there's no logo). */
export function brand(info, extra) {
  const mark = info && info.logo
    ? el("img", { class: "logo", src: `/api/logo?v=${info.logo}`, alt: "" })
    : el("span", { class: "dot" });
  return el("div", { class: "brand" }, mark, info ? info.name : "Loyalty card", extra || null);
}

/** 26 stamps on a 6-for-free card: 4 ready, 2 towards the next. */
export function progress(card) {
  const ready = Math.floor(card.stamps / card.needed);
  const towards = card.stamps - ready * card.needed;
  // A card that's exactly full shows as full (10 of 10) until the reward is claimed,
  // rather than an empty "0 of 10", which looks as if the stamps vanished.
  const full = ready > 0 && towards === 0;
  return { ready, towards, full, shown: full ? card.needed : towards };
}

export function readyLabel(ready, reward) {
  return ready === 1 ? `Free ${reward} ready!` : `${ready} free ${reward}s ready!`;
}

/** "4 free coffees ready, and 2 of 6 towards the next" */
export function standing(card, reward) {
  const { ready, towards, full } = progress(card);
  const next = `${towards} of ${card.needed}`;
  if (!ready) return next;
  const readyText = `${ready} free ${reward}${ready === 1 ? "" : "s"} ready`;
  return full ? readyText : `${readyText}, and ${next} towards the next`;
}

/** Each letter bounces in turn, like a Mexican wave. Words stay together so lines wrap nicely.
 *  (Delays are set through JS, which the Content-Security-Policy allows.) */
export function dancing(text, cls = "") {
  let i = 0;
  const words = text.split(" ").map((w) => el("span", { class: "word" },
    Array.from(w).map((ch) => {
      const s = el("span", {}, ch);
      s.style.animationDelay = `${(i++) * 0.08}s`;
      return s;
    })));
  const node = el("div", { class: `dance ${cls}`.trim(), "aria-label": text, role: "text" });
  words.forEach((w, n) => { if (n) node.append(" "); node.append(w); });
  for (const s of node.querySelectorAll(".word")) s.setAttribute("aria-hidden", "true");
  return node;
}

export function stampGrid(stamps, needed) {
  const filled = Math.min(stamps, needed);
  return el("div", { class: "stamps", role: "img", "aria-label": `${stamps} of ${needed} stamps` },
    Array.from({ length: needed }, (_, i) => el("div", { class: i < filled ? "stamp on" : "stamp" }, i < filled ? "✓" : String(i + 1))));
}

export function banner(kind, text) {
  return el("div", { class: `banner ${kind}`, role: kind === "bad" ? "alert" : "status" }, text);
}
